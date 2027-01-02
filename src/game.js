'use strict';

/**
 * Reine Spiellogik ohne Netzwerk und Datenbank.
 * Ungültige Eingaben werfen einen GameError, dessen Text direkt angezeigt werden kann.
 */

const crypto = require('crypto');
const { GameError, cleanText, cleanNumber } = require('./common');
const { MINIGAMES, dropPlayer } = require('./minigames');

const START_LIVES = 3;
const MAX_LIVES = 5;
const MAX_PLAYERS = 60;
const MAX_OPTIONS = 12;
const MAX_LIST = 20;
const MAX_SOLUTIONS = 50;
const COUNTDOWN = { min: 5, max: 600 }; // Sekunden
const LIMITS = { name: 24, question: 500, option: 200, answer: 500, url: 2000 };

const ANSWER_TYPES = ['TEXT', 'LIST', 'MC', 'SEQUENCE', 'ESTIMATE', 'MATCHING', 'PLAYER_VOTE'];
/** Hier kann der Gamemaster nach der Auflösung Antworten als richtig markieren. */
const MARK_TYPES = ['TEXT', 'LIST', 'MC', 'SEQUENCE', 'ESTIMATE', 'MATCHING'];
/** Nur zum Anzeigen: keine Antworten, keine Auflösung, kein Archiv. */
const PASSIVE_TYPES = ['INFO', 'VIDEO_STREAM'];
/**
 * Stechen über targetPlayers: Beim Schätzen antworten nur die Ausgewählten,
 * beim Voting stimmen alle ab, aber nur die Ausgewählten sind wählbar.
 */
const TIEBREAK_TYPES = ['ESTIMATE', 'PLAYER_VOTE'];
const TYPES = [...ANSWER_TYPES, ...PASSIVE_TYPES, 'OFFLINE_RESULTS', ...Object.keys(MINIGAMES)];
const MAX_UNDO = 20;

const DEFAULT_QUESTIONS = {
    MC: 'Wähle aus:',
    SEQUENCE: 'Bring in die richtige Reihenfolge:',
    MATCHING: 'Ordne zu:',
    PLAYER_VOTE: 'Wer soll ein Leben verlieren?',
    ESTIMATE: 'Schätze:',
    OFFLINE_RESULTS: 'Ergebnisse',
    VIDEO_STREAM: 'Video',
};

const emptyRound = () => ({
    id: crypto.randomUUID(),
    type: 'WAITING',
    question: '',
    options: [],
    pairs: [],
    shuffledRight: [],
    targetPlayers: [],
    powerVoter: [],
    min: null, // Schätzen ohne Bereich: min und max bleiben leer
    max: null,
    answerCount: 1,
    correctAnswer: null,
    image: null,
    audio: null,
    videoData: null, // YouTube-ID
    link: null,
    hidden: false, // Info oder Video versteckt: Die Spieler sehen den Wartebildschirm
    imageRevealed: false,
    textRevealed: true,
    answeringOpen: false,
    isInputBlocked: false,
    revealed: false,
    revealedAnswers: [], // einzeln aufgedeckte Spieler, zuletzt aufgedeckte am Ende
    marks: {}, // Vom Gamemaster als richtig markiert: { Name: true } oder beim Aufzählen { Name: [Index, ...] }
    mini: null, // Zustand eines Minispiels oder der Finalrunde
    startTime: null,
    endTime: null,
    deadline: null, // Ende des Countdowns, danach schließt die Abgabe
});

function shuffle(list) {
    const arr = [...list];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

const hasValue = (v) => v !== null && v !== undefined && v !== '';

// Firestore reserviert Schlüssel der Form __x__ (das schließt __proto__ mit ein).
const isReservedKey = (s) => /^__.*__$/.test(s);

function cleanName(value) {
    if (typeof value !== 'string') throw new GameError('Bitte gib einen Namen ein.');
    const name = value.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
    if (!name) throw new GameError('Bitte gib einen Namen ein.');
    if (name.length > LIMITS.name) throw new GameError(`Der Name darf höchstens ${LIMITS.name} Zeichen haben.`);
    if (isReservedKey(name) || /[/\\]/.test(name)) throw new GameError('Dieser Name ist nicht erlaubt.');
    return name;
}

/** Erkennt alle üblichen YouTube-Links (watch, share, live, shorts, embed) und liefert die Video-ID. */
function youtubeId(value) {
    let url;
    try { url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`); } catch { return null; }
    const host = url.hostname.replace(/^(www|m|music)\./, '');
    const parts = url.pathname.split('/').filter(Boolean);
    let id = null;
    if (host === 'youtu.be') [id] = parts;
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        id = ['embed', 'live', 'shorts', 'v'].includes(parts[0]) ? parts[1] : url.searchParams.get('v');
    }
    return /^[\w-]{11}$/.test(id || '') ? id : null;
}

function webLink(value) {
    try {
        const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
        return ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.') ? url.href : null;
    } catch { return null; }
}

const newCode = () => String(crypto.randomInt(1000, 10000));

function sameItems(a, b) {
    if (a.length !== b.length) return false;
    const x = [...a].sort();
    const y = [...b].sort();
    return x.every((v, i) => v === y[i]);
}

class Game {
    constructor(id = `game_${Date.now()}`) {
        this.id = id;
        /** @type {Map<string, {code: string, lives: number, hasAnswered: boolean, answer: any, isVerified: boolean}>} */
        this.players = new Map();
        this.round = emptyRound();
        this.history = [];
        this.roundNumber = 1;
        this.started = false; // Bis zur ersten Frage werden die Spieler begrüßt
    }

    // --- Laden / Speichern -------------------------------------------------

    /** Liest auch Spielstände der alten Version. */
    static fromData(id, data = {}) {
        const game = new Game(id);
        for (const [name, p] of Object.entries(data.players || {})) {
            game.players.set(name, {
                code: String(p.code || newCode()),
                lives: Number.isFinite(p.lives) ? p.lives : START_LIVES,
                hasAnswered: Boolean(p.hasAnswered),
                answer: p.answer ?? null,
                isVerified: Boolean(p.isVerified),
            });
        }
        const base = emptyRound();
        for (const key of Object.keys(base)) {
            const saved = data.currentRound?.[key];
            if (saved !== undefined && saved !== null) base[key] = saved;
        }
        // Früher gab es bei Multiple Choice nur eine Antwort und beim Zuordnen durfte sich rechts etwas wiederholen.
        if (base.type === 'MC') {
            if (typeof base.correctAnswer === 'string') base.correctAnswer = [base.correctAnswer];
            for (const p of game.players.values()) if (typeof p.answer === 'string') p.answer = [p.answer];
        }
        if (base.type === 'MATCHING' && base.shuffledRight.length !== base.pairs.length) {
            base.shuffledRight = shuffle(base.pairs.map((p) => p.right));
        }
        game.round = base;
        game.history = Array.isArray(data.sessionHistory) ? data.sessionHistory : [];
        game.roundNumber = data.globalRoundCounter || 1;
        game.started = data.started ?? (game.roundNumber > 1 || game.history.length > 0 || base.type !== 'WAITING');
        return game;
    }

    toData() {
        return structuredClone({
            gameId: this.id,
            players: Object.fromEntries(this.players),
            currentRound: this.round,
            sessionHistory: this.history,
            globalRoundCounter: this.roundNumber,
            started: this.started,
        });
    }

    // --- Spieler -----------------------------------------------------------

    /** Findet Spieler unabhängig von Groß-/Kleinschreibung und liefert die gespeicherte Schreibweise. */
    findName(value) {
        const wanted = cleanName(value);
        if (this.players.has(wanted)) return wanted;
        const lower = wanted.toLocaleLowerCase('de');
        for (const name of this.players.keys()) {
            if (name.toLocaleLowerCase('de') === lower) return name;
        }
        return null;
    }

    /** Legt den Spieler an, falls es ihn noch nicht gibt. */
    announce(value) {
        const existing = this.findName(value);
        if (existing) return { name: existing, isNew: false };
        if (this.players.size >= MAX_PLAYERS) throw new GameError('Das Spiel ist voll.');
        const name = cleanName(value);
        this.players.set(name, {
            code: newCode(), lives: START_LIVES, hasAnswered: false, answer: null, isVerified: false,
        });
        return { name, isNew: true };
    }

    createPlayer(value) {
        if (this.findName(value)) throw new GameError('Diesen Namen gibt es schon.');
        return this.announce(value).name;
    }

    removePlayer(name) {
        if (!this.players.delete(name)) throw new GameError('Spieler nicht gefunden.');
        for (const [, p] of this.players) {
            if (this.round.type === 'PLAYER_VOTE' && p.answer === name) this.clearAnswer(p);
        }
        // Bliebe die Zielgruppe leer, dürften plötzlich alle antworten.
        if (this.round.targetPlayers.includes(name)) {
            this.round.targetPlayers = this.round.targetPlayers.filter((n) => n !== name);
            if (!this.round.targetPlayers.length) this.round.answeringOpen = false;
        }
        this.round.powerVoter = this.round.powerVoter.filter((n) => n !== name);
        this.round.revealedAnswers = this.round.revealedAnswers.filter((n) => n !== name);
        delete this.round.marks[name];
        if (this.round.mini) dropPlayer(this.round.mini, name);
    }

    verify(name, code) {
        const p = this.players.get(name);
        if (!p || p.code !== String(code ?? '').trim()) return false;
        p.isVerified = true;
        return true;
    }

    changeLives(name, amount) {
        const p = this.players.get(name);
        if (!p) throw new GameError('Spieler nicht gefunden.');
        if (!Number.isInteger(amount)) throw new GameError('Ungültige Anzahl Leben.');
        p.lives = Math.min(MAX_LIVES, Math.max(0, p.lives + amount));
    }

    clearAnswer(p) {
        p.answer = null;
        p.hasAnswered = false;
    }

    // --- Fragen ------------------------------------------------------------

    isTargeted(name) {
        if (this.round.mini) return this.round.mini.participants.includes(name);
        return this.round.type === 'PLAYER_VOTE' || !this.round.targetPlayers.length || this.round.targetPlayers.includes(name);
    }

    canAnswer(name) {
        const p = this.players.get(name);
        return Boolean(p && p.isVerified && p.lives > 0 && this.isTargeted(name));
    }

    startQuestion(input) {
        const round = this.buildRound(input || {});
        const placements = round.type === 'OFFLINE_RESULTS' ? this.checkPlacements(input.placements) : null;
        this.archiveQuestion();
        this.round = round;
        this.started = true;
        for (const p of this.players.values()) this.clearAnswer(p);
        if (placements) this.applyPlacements(placements);
    }

    buildRound(input) {
        const { type } = input;
        if (!TYPES.includes(type)) throw new GameError('Unbekannter Fragetyp.');

        const round = emptyRound();
        round.type = type;
        if (Object.hasOwn(MINIGAMES, type)) {
            const names = [...this.players].filter(([, p]) => p.isVerified && p.lives > 0).map(([name]) => name);
            round.mini = { ...MINIGAMES[type].create(input, names), rev: 0, undo: [] };
            round.question = MINIGAMES[type].question(round.mini);
            return round;
        }
        round.question = cleanText(input.question, LIMITS.question);
        round.image = input.image || null;
        round.audio = input.audio || null;
        round.answeringOpen = ANSWER_TYPES.includes(type);
        round.startTime = round.answeringOpen ? Date.now() : null;

        const known = (list) => (Array.isArray(list) ? list : [])
            .filter((n) => this.players.get(n)?.isVerified);
        if (TIEBREAK_TYPES.includes(type)) {
            round.targetPlayers = [...new Set(known(input.targetPlayers))].filter((n) => this.players.get(n).lives > 0);
            if (round.targetPlayers.length === 1) throw new GameError('Wähle für das Stechen mindestens zwei Kandidaten aus.');
        }

        if (type === 'MC' || type === 'SEQUENCE') {
            const options = (Array.isArray(input.options) ? input.options : [])
                .map((o) => cleanText(o, LIMITS.option)).filter(Boolean);
            if (options.length < 2) throw new GameError('Gib mindestens zwei Einträge an.');
            if (options.length > MAX_OPTIONS) throw new GameError(`Höchstens ${MAX_OPTIONS} Einträge sind möglich.`);
            if (new Set(options).size !== options.length) throw new GameError('Jeder Eintrag darf nur einmal vorkommen.');
            round.options = shuffle(options);
            if (type === 'SEQUENCE') {
                round.correctAnswer = options;
            } else {
                const correct = (Array.isArray(input.correctAnswer) ? input.correctAnswer : [])
                    .map((o) => cleanText(o, LIMITS.option));
                const matching = options.filter((o) => correct.includes(o));
                round.correctAnswer = matching.length ? matching : null;
            }
        } else if (type === 'MATCHING') {
            const pairs = (Array.isArray(input.pairs) ? input.pairs : [])
                .map((p) => ({ left: cleanText(p?.left, LIMITS.option), right: cleanText(p?.right, LIMITS.option) }))
                .filter((p) => p.left || p.right);
            if (pairs.some((p) => !p.left || !p.right)) throw new GameError('Jedes Paar braucht beide Seiten.');
            if (pairs.length < 2) throw new GameError('Gib mindestens zwei Paare an.');
            if (pairs.length > MAX_OPTIONS) throw new GameError(`Höchstens ${MAX_OPTIONS} Paare sind möglich.`);
            if (new Set(pairs.map((p) => p.left)).size !== pairs.length) throw new GameError('Links darf jeder Begriff nur einmal vorkommen.');
            if (new Set(pairs.map((p) => p.right)).size !== pairs.length) throw new GameError('Rechts darf jeder Begriff nur einmal vorkommen.');
            if (pairs.some((p) => isReservedKey(p.left))) throw new GameError('Ein Begriff ist nicht erlaubt.');
            round.pairs = pairs;
            round.shuffledRight = shuffle(pairs.map((p) => p.right));
            round.correctAnswer = Object.fromEntries(pairs.map((p) => [p.left, p.right]));
        } else if (type === 'ESTIMATE') {
            const min = cleanNumber(input.min);
            const max = cleanNumber(input.max);
            const ranged = hasValue(input.min) || hasValue(input.max);
            if (ranged && (min === null || max === null)) {
                throw new GameError('Gib Minimum und Maximum als Zahl an oder lass beide Felder leer.');
            }
            if (ranged && min >= max) throw new GameError('Das Minimum muss kleiner als das Maximum sein.');
            round.min = min;
            round.max = max;
            if (hasValue(input.correctAnswer)) {
                round.correctAnswer = cleanNumber(input.correctAnswer);
                if (round.correctAnswer === null) throw new GameError('Die Lösung muss eine Zahl sein.');
                if (ranged && (round.correctAnswer < min || round.correctAnswer > max)) {
                    throw new GameError('Die Lösung liegt außerhalb des Bereichs.');
                }
            }
        } else if (type === 'TEXT') {
            round.correctAnswer = cleanText(input.correctAnswer, LIMITS.answer) || null;
        } else if (type === 'LIST') {
            const count = cleanNumber(input.answerCount);
            if (!Number.isInteger(count) || count < 1 || count > MAX_LIST) {
                throw new GameError(`Die Anzahl muss zwischen 1 und ${MAX_LIST} liegen.`);
            }
            round.answerCount = count;
            const solutions = [...new Set((Array.isArray(input.correctAnswer) ? input.correctAnswer : [])
                .map((s) => cleanText(s, LIMITS.option)).filter(Boolean))];
            if (solutions.length > MAX_SOLUTIONS) throw new GameError(`Höchstens ${MAX_SOLUTIONS} Lösungen sind möglich.`);
            round.correctAnswer = solutions.length ? solutions : null;
        } else if (type === 'VIDEO_STREAM') {
            round.videoData = youtubeId(cleanText(input.video, LIMITS.url));
            if (!round.videoData) throw new GameError('Das ist kein gültiger YouTube-Link.');
        } else if (type === 'INFO') {
            const link = cleanText(input.link, LIMITS.url);
            round.link = link ? webLink(link) : null;
            if (link && !round.link) throw new GameError('Das ist kein gültiger Link.');
        } else if (type === 'PLAYER_VOTE') {
            round.powerVoter = [...new Set(known(input.powerVoter))];
        }

        if (!round.question) {
            if (type === 'ESTIMATE' && round.min !== null) round.question = `Schätze zwischen ${round.min} und ${round.max}:`;
            else if (type === 'LIST') round.question = `Nenne ${round.answerCount} Dinge:`;
            else if (DEFAULT_QUESTIONS[type]) round.question = DEFAULT_QUESTIONS[type];
            else throw new GameError('Gib einen Text ein.');
        }
        return round;
    }

    submitAnswer(name, answer) {
        if (this.round.type === 'WAITING' || !this.round.answeringOpen) throw new GameError('Die Abgabe ist geschlossen.');
        if (this.round.isInputBlocked) throw new GameError('Die Eingabe ist gerade gesperrt.');
        if (!this.canAnswer(name)) throw new GameError('Du nimmst an dieser Frage nicht teil.');
        const value = this.checkAnswer(name, answer);
        const p = this.players.get(name);
        p.answer = value;
        p.hasAnswered = true;
        if (this.round.mini) this.round.mini.steps.at(-1).answers[name] = value;
    }

    /**
     * Aktion des Gamemasters in einem Minispiel.
     * rev ist der Stand, den er beim Klicken gesehen hat: Ein Doppelklick zählt so nur einmal.
     */
    miniAction({ action, rev, ...data }) {
        const { round } = this;
        if (!round.mini) throw new GameError('Gerade läuft kein Minispiel.');
        const game = MINIGAMES[round.type];
        if (rev !== undefined && rev !== round.mini.rev) return;
        const { undo, ...before } = round.mini;
        let outcome = null;
        if (action === 'undo') {
            if (!undo.length) throw new GameError('Es gibt nichts zum Zurücknehmen.');
            round.mini = { ...JSON.parse(undo.at(-1)), undo: undo.slice(0, -1) };
        } else {
            if (!Object.hasOwn(game.actions, action)) throw new GameError('Unbekannte Aktion.');
            const next = structuredClone(before);
            outcome = game.actions[action](next, data);
            round.mini = { ...next, undo: game.undoable ? [...undo, JSON.stringify(before)].slice(-MAX_UNDO) : [] };
        }
        round.mini.rev = before.rev + 1;
        round.question = game.question(round.mini);
        if (outcome === 'step') {
            // Mit neuer Kennung, damit keine verspätete Antwort bei der nächsten Frage landet.
            Object.assign(round, { id: crypto.randomUUID(), startTime: Date.now(), endTime: null, deadline: null, answeringOpen: true });
            for (const p of this.players.values()) this.clearAnswer(p);
        } else if (outcome === 'close') this.closeAnswers();
    }

    closeAnswers() {
        this.round.answeringOpen = false;
        this.round.deadline = null;
        this.round.endTime ??= Date.now();
    }

    checkAnswer(name, answer) {
        const { round } = this;
        if (round.mini) return MINIGAMES[round.type].checkAnswer(round.mini, answer);
        const invalid = new GameError('Diese Antwort ist ungültig.');
        switch (round.type) {
            case 'MC':
                if (!Array.isArray(answer) || answer.some((a) => !round.options.includes(a))) throw invalid;
                if (!answer.length) throw new GameError('Wähle mindestens eine Antwort aus.');
                return round.options.filter((o) => answer.includes(o));
            case 'SEQUENCE':
                if (!Array.isArray(answer) || !sameItems(answer, round.options)) throw invalid;
                return [...answer];
            case 'ESTIMATE': {
                const n = cleanNumber(answer);
                if (n === null) throw new GameError('Gib eine Zahl ein.');
                if (round.min === null) {
                    if (!Number.isSafeInteger(n)) throw new GameError('Gib eine ganze Zahl ein.');
                    return n;
                }
                if (n < round.min || n > round.max) {
                    throw new GameError(`Die Zahl muss zwischen ${round.min} und ${round.max} liegen.`);
                }
                return n;
            }
            case 'MATCHING': {
                if (!answer || typeof answer !== 'object') throw invalid;
                const matched = round.pairs.map(({ left }) => [left, Object.hasOwn(answer, left) ? answer[left] : null]);
                if (!sameItems(matched.map(([, right]) => right), round.shuffledRight)) {
                    throw new GameError('Ordne jeden Begriff genau einmal zu.');
                }
                return Object.fromEntries(matched);
            }
            case 'TEXT': {
                const text = cleanText(answer, LIMITS.answer);
                if (!text) throw new GameError('Gib eine Antwort ein.');
                return text;
            }
            case 'LIST': {
                if (!Array.isArray(answer)) throw invalid;
                const items = answer.slice(0, round.answerCount).map((a) => cleanText(a, LIMITS.option)).filter(Boolean);
                if (!items.length) throw new GameError('Gib mindestens eine Antwort ein.');
                return items;
            }
            case 'PLAYER_VOTE': {
                const target = this.players.get(answer);
                if (!target || !target.isVerified || target.lives <= 0) throw invalid;
                if (round.targetPlayers.length && !round.targetPlayers.includes(answer)) {
                    throw new GameError('Dieser Kandidat steht nicht im Stechen.');
                }
                return answer;
            }
            default:
                throw invalid;
        }
    }

    /** Platzierungen aus einem Spiel außerhalb der Seite. Gleiche Plätze sind erlaubt, leere Felder nehmen nicht teil. */
    checkPlacements(input) {
        const placements = Object.entries(input || {})
            .filter(([name, value]) => this.players.get(name)?.isVerified && hasValue(cleanText(value, 10)))
            .map(([name, value]) => [name, cleanNumber(value)]);
        if (!placements.length) throw new GameError('Trag mindestens eine Platzierung ein.');
        if (placements.some(([, n]) => !Number.isInteger(n) || n < 1 || n > MAX_PLAYERS)) {
            throw new GameError(`Platzierungen sind ganze Zahlen von 1 bis ${MAX_PLAYERS}.`);
        }
        return placements;
    }

    /** Eine reine Anzeige: Sie ist sofort für alle sichtbar. */
    applyPlacements(placements) {
        for (const p of this.players.values()) this.clearAnswer(p);
        for (const [name, n] of placements) Object.assign(this.players.get(name), { answer: n, hasAnswered: true });
        this.round.revealed = true;
    }

    changePlacements(input) {
        if (this.round.type !== 'OFFLINE_RESULTS') throw new GameError('Gerade werden keine Ergebnisse gezeigt.');
        this.applyPlacements(this.checkPlacements(input));
    }

    requireQuestion() {
        if (this.round.type === 'WAITING' || this.round.mini || PASSIVE_TYPES.includes(this.round.type)) {
            throw new GameError('Es läuft keine Frage.');
        }
    }

    setOpen(open) {
        const { mini } = this.round;
        if (mini) {
            const step = mini.phase === 'play' && mini.steps?.at(-1);
            if (!step || (open && step.shown)) throw new GameError('Gerade gibt es keine Abgabe.');
        } else this.requireQuestion();
        if (open && (this.round.revealed || this.round.type === 'OFFLINE_RESULTS')) {
            throw new GameError('Diese Frage lässt sich nicht wieder öffnen.');
        }
        this.round.answeringOpen = open;
        this.round.deadline = null;
        this.round.endTime = open ? null : (this.round.endTime ?? Date.now());
        if (open) this.round.revealedAnswers = [];
    }

    /** Startet einen Countdown oder bricht ihn ab (seconds = null). */
    setCountdown(seconds) {
        if (!this.round.answeringOpen) throw new GameError('Die Abgabe ist schon geschlossen.');
        if (seconds === null) { this.round.deadline = null; return; }
        const n = cleanNumber(seconds);
        if (!Number.isInteger(n) || n < COUNTDOWN.min || n > COUNTDOWN.max) {
            throw new GameError(`Der Countdown muss zwischen ${COUNTDOWN.min} und ${COUNTDOWN.max} Sekunden liegen.`);
        }
        this.round.deadline = Date.now() + n * 1000;
    }

    /** Verbleibende Millisekunden oder null, wenn kein Countdown läuft. */
    remaining() {
        const { answeringOpen, deadline } = this.round;
        return answeringOpen && deadline ? Math.max(0, deadline - Date.now()) : null;
    }

    reveal() {
        this.requireQuestion();
        this.closeAnswers();
        this.round.revealed = true;
        this.round.textRevealed = true;
    }

    /** Deckt die Antwort eines einzelnen Spielers auf. */
    revealSingle(name) {
        this.requireQuestion();
        if (this.round.answeringOpen) throw new GameError('Schließe zuerst die Abgabe.');
        if (!this.players.get(name)?.hasAnswered) throw new GameError('Dieser Kandidat hat nicht geantwortet.');
        if (!this.round.revealedAnswers.includes(name)) this.round.revealedAnswers.push(name);
    }

    /** Deckt alle Antworten auf, die Lösung bleibt geheim. */
    revealAnswers() {
        this.requireQuestion();
        if (this.round.answeringOpen) throw new GameError('Schließe zuerst die Abgabe.');
        const answered = [...this.players].filter(([, p]) => p.hasAnswered).map(([name]) => name);
        if (!answered.length) throw new GameError('Es gibt keine Antworten.');
        this.round.revealedAnswers = [...new Set([...this.round.revealedAnswers, ...answered])];
    }

    /** Markiert eine Antwort als richtig, beim Aufzählen den einzelnen Eintrag. */
    setMark(name, { item, correct }) {
        const { round } = this;
        if (!MARK_TYPES.includes(round.type) || !round.revealed) throw new GameError('Löse die Frage zuerst auf.');
        const p = this.players.get(name);
        if (!p?.hasAnswered) throw new GameError('Dieser Kandidat hat nicht geantwortet.');
        if (round.type !== 'LIST') {
            if (correct) round.marks[name] = true;
            else delete round.marks[name];
            return;
        }
        if (!Number.isInteger(item) || item < 0 || item >= p.answer.length) throw new GameError('Diesen Eintrag gibt es nicht.');
        const items = new Set(Object.hasOwn(round.marks, name) ? round.marks[name] : []);
        if (correct) items.add(item);
        else items.delete(item);
        if (items.size) round.marks[name] = [...items].sort((a, b) => a - b);
        else delete round.marks[name];
    }

    /** Zeigt oder verbirgt Bild, Fragetext oder die ganze Info und sperrt die Eingabe. */
    setDisplay({ image, text, blocked, hidden }) {
        if (typeof image === 'boolean') this.round.imageRevealed = image;
        if (typeof text === 'boolean') this.round.textRevealed = text;
        if (typeof blocked === 'boolean') this.round.isInputBlocked = blocked;
        if (typeof hidden === 'boolean' && PASSIVE_TYPES.includes(this.round.type)) this.round.hidden = hidden;
    }

    archiveQuestion() {
        const { round } = this;
        if (round.type === 'WAITING' || PASSIVE_TYPES.includes(round.type)) return;
        if (round.mini) {
            this.history.push({
                question: MINIGAMES[round.type].title, type: round.type, correctAnswer: null, answers: {}, revealed: true,
                result: MINIGAMES[round.type].result(round.mini),
            });
            return;
        }
        const answers = {};
        for (const [name, p] of this.players) {
            if (p.hasAnswered && hasValue(p.answer)) answers[name] = p.answer;
        }
        this.history.push({
            question: round.question,
            type: round.type,
            correctAnswer: round.correctAnswer,
            answers,
            marks: round.marks,
            answerCount: round.answerCount,
            revealed: round.revealed,
        });
    }

    /** Schließt die Spielrunde ab und liefert den Archiv-Eintrag (oder null, wenn nichts gespielt wurde). */
    finishRound() {
        this.archiveQuestion();
        if (!this.history.length) return null;
        const record = {
            roundId: this.roundNumber,
            playerLives: Object.fromEntries([...this.players].map(([n, p]) => [n, p.lives])),
            questions: this.history,
        };
        this.history = [];
        this.roundNumber++;
        this.round = emptyRound();
        for (const p of this.players.values()) this.clearAnswer(p);
        return record;
    }

    // --- Sichten -----------------------------------------------------------

    isAnswerShown(name) {
        return this.round.revealed || this.round.revealedAnswers.includes(name);
    }

    /** Zählt nur Stimmen, die schon aufgedeckt sind. */
    tally() {
        const votes = new Map();
        for (const [name, p] of this.players) {
            if (!p.hasAnswered || !p.answer || !this.isAnswerShown(name)) continue;
            const weight = this.round.powerVoter.includes(name) ? 2 : 1;
            votes.set(p.answer, (votes.get(p.answer) || 0) + weight);
        }
        return [...votes].map(([name, count]) => ({ name, votes: count })).sort((a, b) => b.votes - a.votes);
    }

    /** Was alle Spieler sehen dürfen: keine Codes, keine Lösung und keine Antworten vor der Auflösung. */
    publicView(connected = new Set()) {
        const { round } = this;
        const shown = round.revealed;
        const isVote = round.type === 'PLAYER_VOTE';
        const anyShown = shown || round.revealedAnswers.length > 0;
        return {
            gameId: this.id,
            roundNumber: this.roundNumber,
            started: this.started,
            round: {
                id: round.id,
                type: round.type,
                question: round.textRevealed && !round.hidden ? round.question : null,
                options: round.options,
                answerCount: round.answerCount,
                lefts: round.pairs.map((p) => p.left),
                rights: round.shuffledRight,
                targetPlayers: round.targetPlayers,
                min: round.min,
                max: round.max,
                image: round.imageRevealed && !round.hidden ? round.image : null,
                hasHiddenImage: Boolean(round.image && !round.imageRevealed && !round.hidden),
                video: round.hidden ? null : round.videoData,
                audio: round.hidden ? null : round.audio,
                link: round.hidden ? null : round.link,
                hidden: round.hidden,
                answeringOpen: round.answeringOpen,
                isInputBlocked: round.isInputBlocked,
                revealed: shown,
                revealedAnswers: round.revealedAnswers,
                elapsed: round.startTime ? Math.max(0, (round.endTime ?? Date.now()) - round.startTime) : null,
                remaining: this.remaining(),
                mini: round.mini && MINIGAMES[round.type].view(round.mini),
                correctAnswer: shown ? round.correctAnswer : null,
                marks: shown ? round.marks : {},
                tally: anyShown && isVote ? this.tally() : null,
            },
            players: [...this.players].filter(([, p]) => p.isVerified).map(([name, p]) => ({
                name,
                lives: p.lives,
                hasAnswered: p.hasAnswered,
                connected: connected.has(name),
                // Wer für wen gestimmt hat, sieht nur der Gamemaster.
                answer: !isVote && this.isAnswerShown(name) ? p.answer : null,
            })),
            history: this.history.filter((q) => q.type !== 'PLAYER_VOTE')
                .map(({ question, type, answers, correctAnswer, marks = {}, answerCount = null, revealed = false, result = null }) => ({
                    // Was nie aufgelöst wurde, bleibt auch beim Voting geheim.
                    question, type, answers, marks, answerCount, result, correctAnswer: revealed ? correctAnswer : null,
                })),
        };
    }

    miniGmView() {
        if (!this.round.mini) return null;
        const { undo, ...mini } = this.round.mini;
        return { ...mini, ...MINIGAMES[this.round.type].gmView(mini), canUndo: undo.length > 0 };
    }

    gmView(connected = new Set()) {
        const view = this.publicView(connected);
        view.round = {
            ...view.round,
            question: this.round.question,
            image: this.round.image,
            video: this.round.videoData,
            audio: this.round.audio,
            link: this.round.link,
            imageRevealed: this.round.imageRevealed,
            textRevealed: this.round.textRevealed,
            correctAnswer: this.round.correctAnswer,
            powerVoter: this.round.powerVoter,
            mini: this.miniGmView(),
        };
        view.players = [...this.players].map(([name, p]) => ({
            name, ...p, connected: connected.has(name), canAnswer: this.canAnswer(name),
        }));
        view.history = this.history;
        return view;
    }
}

module.exports = { Game, GameError, LIMITS, youtubeId };
