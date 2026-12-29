'use strict';

/**
 * Reine Spiellogik ohne Netzwerk und Datenbank.
 * Ungültige Eingaben werfen einen GameError, dessen Text direkt angezeigt werden kann.
 */

const crypto = require('crypto');

const START_LIVES = 3;
const MAX_LIVES = 5;
const MAX_PLAYERS = 60;
const MAX_OPTIONS = 12;
const MAX_LIST = 20;
const LIMITS = { name: 24, question: 500, option: 200, answer: 500, solution: 1000, url: 2000 };

const ANSWER_TYPES = ['TEXT', 'LIST', 'MC', 'SEQUENCE', 'ESTIMATE', 'MATCHING', 'PLAYER_VOTE'];
/** Nur zum Anzeigen: keine Antworten, keine Auflösung, kein Archiv. */
const PASSIVE_TYPES = ['INFO', 'VIDEO_STREAM'];
/**
 * Stechen über targetPlayers: Beim Schätzen antworten nur die Ausgewählten,
 * beim Voting stimmen alle ab, aber nur die Ausgewählten sind wählbar.
 */
const TIEBREAK_TYPES = ['ESTIMATE', 'PLAYER_VOTE'];
const TYPES = [...ANSWER_TYPES, ...PASSIVE_TYPES, 'OFFLINE_RESULTS'];

const DEFAULT_QUESTIONS = {
    MC: 'Wähle aus:',
    SEQUENCE: 'Bring in die richtige Reihenfolge:',
    MATCHING: 'Ordne zu:',
    PLAYER_VOTE: 'Wer verliert ein Leben?',
    OFFLINE_RESULTS: 'Ergebnisse',
    VIDEO_STREAM: 'Video',
};

class GameError extends Error {}

const emptyRound = () => ({
    id: crypto.randomUUID(),
    type: 'WAITING',
    question: '',
    options: [],
    pairs: [],
    shuffledRight: [],
    targetPlayers: [],
    powerVoter: [],
    min: 0,
    max: 100,
    answerCount: 1,
    correctAnswer: null,
    image: null,
    audio: null,
    videoData: null, // YouTube-ID
    imageRevealed: false,
    textRevealed: true,
    answeringOpen: false,
    isInputBlocked: false,
    revealed: false,
    revealedAnswers: [], // einzeln aufgedeckte Spieler, zuletzt aufgedeckte am Ende
    startTime: null,
    endTime: null,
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

function cleanText(value, max) {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    return String(value).trim().slice(0, max);
}

function cleanName(value) {
    if (typeof value !== 'string') throw new GameError('Bitte gib einen Namen ein.');
    const name = value.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
    if (!name) throw new GameError('Bitte gib einen Namen ein.');
    if (name.length > LIMITS.name) throw new GameError(`Der Name darf höchstens ${LIMITS.name} Zeichen haben.`);
    if (isReservedKey(name) || /[/\\]/.test(name)) throw new GameError('Dieser Name ist nicht erlaubt.');
    return name;
}

function cleanNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string' || !value.trim()) return null;
    const n = Number(value.trim().replace(',', '.'));
    return Number.isFinite(n) ? n : null;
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
        game.round = base;
        game.history = Array.isArray(data.sessionHistory) ? data.sessionHistory : [];
        game.roundNumber = data.globalRoundCounter || 1;
        return game;
    }

    toData() {
        return structuredClone({
            gameId: this.id,
            players: Object.fromEntries(this.players),
            currentRound: this.round,
            sessionHistory: this.history,
            globalRoundCounter: this.roundNumber,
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
        return this.round.type === 'PLAYER_VOTE' || !this.round.targetPlayers.length || this.round.targetPlayers.includes(name);
    }

    canAnswer(name) {
        const p = this.players.get(name);
        return Boolean(p && p.isVerified && p.lives > 0 && this.isTargeted(name));
    }

    startQuestion(input) {
        const round = this.buildRound(input || {});
        this.archiveQuestion();
        this.round = round;
        for (const p of this.players.values()) this.clearAnswer(p);
    }

    buildRound(input) {
        const { type } = input;
        if (!TYPES.includes(type)) throw new GameError('Unbekannter Fragetyp.');

        const round = emptyRound();
        round.type = type;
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
                const correct = cleanText(input.correctAnswer, LIMITS.option);
                round.correctAnswer = options.includes(correct) ? correct : null;
            }
        } else if (type === 'MATCHING') {
            const pairs = (Array.isArray(input.pairs) ? input.pairs : [])
                .map((p) => ({ left: cleanText(p?.left, LIMITS.option), right: cleanText(p?.right, LIMITS.option) }))
                .filter((p) => p.left || p.right);
            if (pairs.some((p) => !p.left || !p.right)) throw new GameError('Jedes Paar braucht beide Seiten.');
            if (pairs.length < 2) throw new GameError('Gib mindestens zwei Paare an.');
            if (pairs.length > MAX_OPTIONS) throw new GameError(`Höchstens ${MAX_OPTIONS} Paare sind möglich.`);
            if (new Set(pairs.map((p) => p.left)).size !== pairs.length) throw new GameError('Links darf jeder Begriff nur einmal vorkommen.');
            if (pairs.some((p) => isReservedKey(p.left))) throw new GameError('Ein Begriff ist nicht erlaubt.');
            round.pairs = pairs;
            round.shuffledRight = shuffle([...new Set(pairs.map((p) => p.right))]);
            round.correctAnswer = Object.fromEntries(pairs.map((p) => [p.left, p.right]));
        } else if (type === 'ESTIMATE') {
            const min = cleanNumber(input.min);
            const max = cleanNumber(input.max);
            if (min === null || max === null) throw new GameError('Gib Minimum und Maximum als Zahl an.');
            if (min >= max) throw new GameError('Das Minimum muss kleiner als das Maximum sein.');
            round.min = min;
            round.max = max;
            if (hasValue(input.correctAnswer)) {
                round.correctAnswer = cleanNumber(input.correctAnswer);
                if (round.correctAnswer === null) throw new GameError('Die Lösung muss eine Zahl sein.');
                if (round.correctAnswer < min || round.correctAnswer > max) {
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
            round.correctAnswer = cleanText(input.correctAnswer, LIMITS.solution) || null;
        } else if (type === 'VIDEO_STREAM') {
            round.videoData = youtubeId(cleanText(input.video, LIMITS.url));
            if (!round.videoData) throw new GameError('Das ist kein gültiger YouTube-Link.');
        } else if (type === 'PLAYER_VOTE') {
            round.powerVoter = [...new Set(known(input.powerVoter))];
        }

        if (!round.question) {
            if (type === 'ESTIMATE') round.question = `Schätze zwischen ${round.min} und ${round.max}:`;
            else if (type === 'PLAYER_VOTE' && round.targetPlayers.length) round.question = 'Stechen: Wer verliert ein Leben?';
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
    }

    checkAnswer(name, answer) {
        const { round } = this;
        const invalid = new GameError('Diese Antwort ist ungültig.');
        switch (round.type) {
            case 'MC':
                if (!round.options.includes(answer)) throw invalid;
                return answer;
            case 'SEQUENCE':
                if (!Array.isArray(answer) || !sameItems(answer, round.options)) throw invalid;
                return [...answer];
            case 'ESTIMATE': {
                const n = cleanNumber(answer);
                if (n === null) throw new GameError('Gib eine Zahl ein.');
                if (n < round.min || n > round.max) {
                    throw new GameError(`Die Zahl muss zwischen ${round.min} und ${round.max} liegen.`);
                }
                return n;
            }
            case 'MATCHING': {
                if (!answer || typeof answer !== 'object') throw invalid;
                return Object.fromEntries(round.pairs.map(({ left }) => {
                    const right = Object.hasOwn(answer, left) ? answer[left] : null;
                    if (!round.pairs.some((p) => p.right === right)) throw new GameError('Ordne erst alles zu.');
                    return [left, right];
                }));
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
                if (answer === name) throw new GameError('Du kannst nicht für dich selbst stimmen.');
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

    setOfflineResults(results) {
        if (this.round.type !== 'OFFLINE_RESULTS') throw new GameError('Gerade werden keine Ergebnisse eingetragen.');
        for (const [name, value] of Object.entries(results || {})) {
            const p = this.players.get(name);
            if (!p) continue;
            const text = cleanText(value, LIMITS.answer);
            p.answer = text || null;
            p.hasAnswered = Boolean(text);
        }
    }

    requireQuestion() {
        if (this.round.type === 'WAITING' || PASSIVE_TYPES.includes(this.round.type)) {
            throw new GameError('Es läuft keine Frage.');
        }
    }

    setOpen(open) {
        this.requireQuestion();
        if (open && (this.round.revealed || this.round.type === 'OFFLINE_RESULTS')) {
            throw new GameError('Diese Frage lässt sich nicht wieder öffnen.');
        }
        this.round.answeringOpen = open;
        this.round.endTime = open ? null : (this.round.endTime ?? Date.now());
        if (open) this.round.revealedAnswers = [];
    }

    reveal() {
        this.requireQuestion();
        this.round.answeringOpen = false;
        this.round.endTime ??= Date.now();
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

    /** Zeigt oder verbirgt Bild und Fragetext oder sperrt die Eingabe. */
    setDisplay({ image, text, blocked }) {
        if (typeof image === 'boolean') this.round.imageRevealed = image;
        if (typeof text === 'boolean') this.round.textRevealed = text;
        if (typeof blocked === 'boolean') this.round.isInputBlocked = blocked;
    }

    archiveQuestion() {
        const { round } = this;
        if (round.type === 'WAITING' || PASSIVE_TYPES.includes(round.type)) return;
        const answers = {};
        for (const [name, p] of this.players) {
            if (p.hasAnswered && hasValue(p.answer)) answers[name] = p.answer;
        }
        this.history.push({
            question: round.question, type: round.type, correctAnswer: round.correctAnswer, answers,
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
            round: {
                id: round.id,
                type: round.type,
                question: round.textRevealed ? round.question : null,
                options: round.options,
                answerCount: round.answerCount,
                lefts: round.pairs.map((p) => p.left),
                rights: round.shuffledRight,
                targetPlayers: round.targetPlayers,
                min: round.min,
                max: round.max,
                image: round.imageRevealed ? round.image : null,
                hasHiddenImage: Boolean(round.image && !round.imageRevealed),
                video: round.videoData,
                audio: round.audio,
                answeringOpen: round.answeringOpen,
                isInputBlocked: round.isInputBlocked,
                revealed: shown,
                revealedAnswers: round.revealedAnswers,
                elapsed: round.startTime ? Math.max(0, (round.endTime ?? Date.now()) - round.startTime) : null,
                correctAnswer: shown ? round.correctAnswer : null,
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
                .map(({ question, type, answers }) => ({ question, type, answers })),
        };
    }

    gmView(connected = new Set()) {
        const view = this.publicView(connected);
        view.round = {
            ...view.round,
            question: this.round.question,
            image: this.round.image,
            imageRevealed: this.round.imageRevealed,
            textRevealed: this.round.textRevealed,
            correctAnswer: this.round.correctAnswer,
            powerVoter: this.round.powerVoter,
        };
        view.players = [...this.players].map(([name, p]) => ({
            name, ...p, connected: connected.has(name), canAnswer: this.canAnswer(name),
        }));
        view.history = this.history;
        return view;
    }
}

module.exports = { Game, GameError, LIMITS, youtubeId };
