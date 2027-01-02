'use strict';

/**
 * Minispiele und Finalrunde. Jedes Spiel ist ein Objekt mit:
 * create(input, names)  Startzustand aus den Eingaben des Gamemasters
 * question(mini)        Überschrift für alle
 * actions               Aktionen des Gamemasters, sie ändern mini direkt (Game arbeitet auf einer Kopie)
 * view(mini)            was die Spieler sehen dürfen
 * gmView(mini)          Zusätze für den Gamemaster
 * result(mini)          Ergebnis für Voting und Archiv: [{ place, name, members, value }]
 *
 * Gibt eine Aktion 'step' zurück, beginnt eine neue Frage für die Spieler, bei 'close' endet die Abgabe.
 */

const { GameError, cleanText, cleanNumber } = require('./common');

const MAX_STEPS = 20;
const MAX_TEAMS = 12;
const TEXT = 200;
const WORD = 60;
const STRIKES = 3;

const fail = (text) => { throw new GameError(text); };
const list = (value) => (Array.isArray(value) ? value : []);
const texts = (value, max = TEXT) => list(value).map((t) => cleanText(t, max)).filter(Boolean);

function at(items, index, text = 'Diesen Eintrag gibt es nicht.') {
    if (!Number.isInteger(index) || index < 0 || index >= items.length) fail(text);
    return items[index];
}

function makeTeams(input, names) {
    const teams = list(input).map((team) => ({ players: [...new Set(list(team?.players))].filter((n) => names.includes(n)) }));
    if (teams.length < 2) fail('Teile die Kandidaten in mindestens zwei Teams ein.');
    if (teams.length > MAX_TEAMS) fail(`Höchstens ${MAX_TEAMS} Teams sind möglich.`);
    const empty = teams.findIndex((t) => !t.players.length);
    if (empty >= 0) fail(`Team ${empty + 1} ist leer.`);
    const all = teams.flatMap((t) => t.players);
    if (new Set(all).size !== all.length) fail('Jeder Kandidat darf nur in einem Team sein.');
    return teams.map((t, i) => ({ name: `Team ${i + 1}`, players: t.players }));
}

/** rows: [{ name, members, score }]. Gleiche Punkte teilen sich einen Platz. */
function rank(rows, format) {
    return [...rows].sort((a, b) => (b.score > a.score) - (b.score < a.score)).map(({ name, members = [], score }) => ({
        place: 1 + rows.filter((r) => r.score > score).length, name, members, value: format(score),
    }));
}

const points = (n) => (n === 1 ? '1 Punkt' : `${n} Punkte`);

/** Gemeinsames der Spiele, in denen nacheinander Fragen an alle gehen. */
const stepActions = {
    ask(mini, { prompt }) {
        const text = cleanText(prompt, TEXT) || fail('Gib einen Text ein.');
        if (mini.steps.length >= MAX_STEPS) fail(`Mehr als ${MAX_STEPS} Runden gehen nicht.`);
        mini.queue.shift(); // Das Eingabefeld war mit dem nächsten vorbereiteten Text gefüllt.
        mini.steps.push({ prompt: text, answers: {}, shown: false, right: [] });
        mini.phase = 'play';
        return 'step';
    },
    results(mini) {
        if (!mini.steps.length) fail('Es wurde noch nichts gespielt.');
        mini.phase = 'results';
        return 'close';
    },
    resume(mini) { mini.phase = 'play'; },
};

function makeQueue(input) {
    const queue = texts(input.prompts);
    if (queue.length > MAX_STEPS) fail(`Höchstens ${MAX_STEPS} Runden sind möglich.`);
    return queue;
}

const currentPrompt = (mini, title) => (mini.phase === 'play' && mini.steps.length ? mini.steps.at(-1).prompt : title);

// --- Assoziationsspiel -------------------------------------------------------

const ASSOCIATION = {
    title: 'Assoziationsspiel',
    create(input, names) {
        const teams = makeTeams(input.teams, names);
        return { teams, participants: teams.flatMap((t) => t.players), queue: makeQueue(input), steps: [], phase: 'play' };
    },
    question: (mini) => currentPrompt(mini, ASSOCIATION.title),
    checkAnswer: (mini, answer) => cleanText(answer, WORD) || fail('Gib eine Antwort ein.'),
    actions: {
        ...stepActions,
        show(mini, { step, shown }) {
            if (mini.phase !== 'results') fail('Die Präsentation läuft noch nicht.');
            at(mini.steps, step).shown = Boolean(shown);
        },
        mark(mini, { step, team, correct }) {
            const s = at(mini.steps, step);
            at(mini.teams, team);
            s.right = s.right.filter((t) => t !== team);
            if (correct) s.right.push(team);
        },
    },
    scores: (mini, steps) => mini.teams.map((_, i) => steps.filter((s) => s.right.includes(i)).length),
    view(mini) {
        const { phase, teams, participants, steps } = mini;
        const shown = phase === 'results' ? steps.filter((s) => s.shown) : [];
        return {
            phase, teams, participants, number: steps.length,
            steps: shown.map(({ prompt, answers, right }) => ({ prompt, answers, right })),
            scores: ASSOCIATION.scores(mini, shown),
        };
    },
    gmView: (mini) => ({ scores: ASSOCIATION.scores(mini, mini.steps) }),
    result(mini) {
        const scores = ASSOCIATION.scores(mini, mini.steps);
        return mini.teams.map((t, i) => ({ place: null, name: t.name, members: t.players, score: scores[i] }))
            .sort((a, b) => b.score - a.score)
            .map(({ score, ...row }) => ({ ...row, value: `${score} von ${mini.steps.length} Kategorien` }));
    },
};

// --- Wer würde ... -----------------------------------------------------------

const yesCount = (step) => Object.values(step.answers).filter((a) => a.yes).length;

function guessPoints(step, name) {
    if (!Object.hasOwn(step.answers, name)) return 0;
    return [3, 1][Math.abs(step.answers[name].guess - yesCount(step))] ?? 0;
}

const WHO_WOULD = {
    title: 'Wer würde ...',
    create(input, names) {
        if (names.length < 2) fail('Dafür braucht es mindestens zwei Kandidaten.');
        return { participants: [...names], queue: makeQueue(input), steps: [], phase: 'play' };
    },
    question: (mini) => currentPrompt(mini, WHO_WOULD.title),
    checkAnswer(mini, answer) {
        if (typeof answer?.yes !== 'boolean') fail('Wähle Ja oder Nein.');
        const guess = cleanNumber(answer.guess);
        const max = mini.participants.length;
        if (!Number.isInteger(guess) || guess < 0 || guess > max) fail(`Gib eine ganze Zahl von 0 bis ${max} ein.`);
        return { yes: answer.yes, guess };
    },
    actions: {
        ...stepActions,
        resolve(mini) {
            if (mini.phase !== 'play' || !mini.steps.length) fail('Es läuft gerade keine Aussage.');
            mini.steps.at(-1).shown = true;
            return 'close';
        },
    },
    standings: (mini) => rank(mini.participants.map((name) => ({
        name, score: mini.steps.reduce((sum, s) => sum + guessPoints(s, name), 0),
    })), points),
    outcome: (mini, step) => ({
        yes: yesCount(step),
        rows: mini.participants.filter((n) => Object.hasOwn(step.answers, n))
            .map((name) => ({ name, guess: step.answers[name].guess, points: guessPoints(step, name) }))
            .sort((a, b) => b.points - a.points),
    }),
    view(mini) {
        const { phase, participants, steps } = mini;
        const step = phase === 'play' ? steps.at(-1) : null;
        return {
            phase, participants, number: steps.length,
            outcome: step?.shown ? WHO_WOULD.outcome(mini, step) : null,
            standings: phase === 'results' ? WHO_WOULD.standings(mini) : null,
        };
    },
    gmView: (mini) => ({
        standings: WHO_WOULD.standings(mini), outcome: mini.steps.length ? WHO_WOULD.outcome(mini, mini.steps.at(-1)) : null,
    }),
    result: (mini) => WHO_WOULD.standings(mini),
};

// --- Welche Antwort war am häufigsten? ---------------------------------------

/** Startet eine Kategorie. Reihum beginnt jedes Mal das nächste Team. */
function openCategory(mini, index) {
    const starter = index % mini.teams.length;
    Object.assign(mini, { index, owner: starter, turn: starter, strikes: 0, pot: 0, winner: null, phase: 'play' });
}

function award(mini, team) {
    mini.scores[team] += mini.pot;
    mini.winner = team;
    mini.phase = 'done';
}

const TOP_ANSWERS = {
    title: 'Welche Antwort war am häufigsten?',
    undoable: true,
    create(input, names) {
        const teams = makeTeams(input.teams, names);
        const categories = list(input.categories).map((c, i) => {
            const title = cleanText(c?.title, TEXT);
            const answers = list(c?.answers).slice(0, 5)
                .map((a) => ({ text: cleanText(a?.text, TEXT), points: cleanNumber(a?.points), shown: false }))
                .filter((a) => a.text || a.points !== null);
            if (!title && !answers.length) return null;
            if (!title) fail(`Kategorie ${i + 1} braucht einen Namen.`);
            if (!answers.length) fail(`„${title}“ braucht mindestens eine Antwort.`);
            for (const a of answers) {
                if (!a.text) fail(`Bei „${title}“ fehlt eine Antwort.`);
                if (!Number.isInteger(a.points) || a.points < 0 || a.points > 1000) fail(`„${a.text}“ braucht eine ganze Punktzahl.`);
            }
            return { title, answers };
        }).filter(Boolean);
        if (!categories.length) fail('Trag mindestens eine Kategorie ein.');
        if (categories.length > MAX_STEPS) fail(`Höchstens ${MAX_STEPS} Kategorien sind möglich.`);
        const mini = { teams, participants: teams.flatMap((t) => t.players), categories, scores: teams.map(() => 0) };
        openCategory(mini, 0);
        return mini;
    },
    question: (mini) => (mini.phase === 'end' ? TOP_ANSWERS.title : mini.categories[mini.index].title),
    actions: {
        reveal(mini, { answer }) {
            const { answers } = mini.categories[mini.index];
            const a = at(answers, answer);
            if (a.shown || mini.phase === 'end') fail('Dieses Feld ist schon aufgedeckt.');
            a.shown = true;
            if (mini.phase === 'done') return; // Der Rest wird nur noch gezeigt, ohne Punkte.
            mini.pot += a.points;
            if (mini.phase === 'steal') award(mini, mini.turn);
            else if (answers.every((x) => x.shown)) award(mini, mini.owner);
        },
        wrong(mini) {
            const next = (mini.turn + 1) % mini.teams.length;
            if (mini.phase === 'play') {
                mini.strikes++;
                if (mini.strikes < STRIKES) return;
                mini.phase = 'steal';
                mini.turn = next;
            } else if (mini.phase === 'steal') {
                // Jedes andere Team hat einen Versuch, danach behält das erste seine Punkte.
                if (next === mini.owner) award(mini, mini.owner);
                else mini.turn = next;
            } else fail('Die Kategorie ist schon entschieden.');
        },
        turn(mini, { team }) {
            at(mini.teams, team);
            if (!['play', 'steal'].includes(mini.phase)) fail('Die Kategorie ist schon entschieden.');
            if (mini.phase === 'play') mini.owner = team;
            mini.turn = team;
        },
        next(mini) {
            if (mini.phase !== 'done') fail('Die Kategorie läuft noch.');
            if (mini.index + 1 < mini.categories.length) openCategory(mini, mini.index + 1);
            else mini.phase = 'end';
        },
        finish(mini) { mini.phase = 'end'; },
    },
    standings: (mini) => rank(mini.teams.map((t, i) => ({ name: t.name, members: t.players, score: mini.scores[i] })), points),
    view(mini) {
        const { teams, participants, categories, index, turn, owner, strikes, pot, winner, phase, scores } = mini;
        return {
            phase, teams, participants, number: index + 1, total: categories.length, turn, owner, strikes, pot, winner, scores,
            answers: categories[index].answers.map((a) => (a.shown ? { text: a.text, points: a.points } : null)),
            standings: phase === 'end' ? TOP_ANSWERS.standings(mini) : null,
        };
    },
    gmView: (mini) => ({ standings: TOP_ANSWERS.standings(mini) }),
    result: (mini) => TOP_ANSWERS.standings(mini),
};

// --- Einordnen ---------------------------------------------------------------

const aliveSides = (mini) => mini.sides.filter((s) => s.lives > 0);

function setLives(mini, side, lives) {
    side.lives = Math.min(mini.maxLives, Math.max(0, lives));
    if (side.lives > 0) side.out = null;
    else side.out ??= ++mini.outs;
}

function nextSide(mini) {
    for (let i = 1; i <= mini.sides.length; i++) {
        const turn = (mini.turn + i) % mini.sides.length;
        if (mini.sides[turn].lives > 0) { mini.turn = turn; return; }
    }
}

function checkSortingEnd(mini) {
    if (!mini.pool.length || aliveSides(mini).length <= 1) mini.phase = 'end';
}

const SORTING = {
    title: 'Einordnen',
    undoable: true,
    create(input, names) {
        const question = cleanText(input.question, 500) || fail('Gib eine Fragestellung ein.');
        const given = cleanText(input.given, TEXT) || fail('Gib einen Begriff vor, an dem sich alle orientieren.');
        const pool = texts(input.items);
        if (!pool.length) fail('Trag die Begriffe ein, die eingeordnet werden sollen.');
        if (pool.length > 30) fail('Höchstens 30 Begriffe sind möglich.');
        if (new Set([given, ...pool]).size !== pool.length + 1) fail('Jeder Begriff darf nur einmal vorkommen.');
        const lives = cleanNumber(input.lives);
        if (!Number.isInteger(lives) || lives < 1 || lives > 10) fail('Die Anzahl der Leben muss zwischen 1 und 10 liegen.');
        const sides = input.teams ? makeTeams(input.teams, names)
            : [...new Set(list(input.order))].filter((n) => names.includes(n)).map((name) => ({ name, players: [name] }));
        if (sides.length < 2) fail('Dafür braucht es mindestens zwei Kandidaten.');
        return {
            question, pool, line: [{ text: given, given: true }], maxLives: lives, inTeams: Boolean(input.teams),
            sides: sides.map((s) => ({ ...s, lives, out: null })), participants: sides.flatMap((s) => s.players),
            turn: 0, outs: 0, phase: 'play',
        };
    },
    question: (mini) => mini.question,
    actions: {
        /** Richtig eingeordnet: Der Begriff bleibt liegen, der Nächste ist dran. */
        place(mini, { item, index }) {
            if (mini.phase !== 'play') fail('Das Spiel ist schon vorbei.');
            if (!mini.pool.includes(item)) fail('Dieser Begriff ist schon eingeordnet.');
            if (!Number.isInteger(index) || index < 0 || index > mini.line.length) fail('Diesen Platz gibt es nicht.');
            mini.pool = mini.pool.filter((t) => t !== item);
            mini.line.splice(index, 0, { text: item, given: false });
            nextSide(mini);
            checkSortingEnd(mini);
        },
        wrong(mini) {
            if (mini.phase !== 'play') fail('Das Spiel ist schon vorbei.');
            const side = mini.sides[mini.turn];
            setLives(mini, side, side.lives - 1);
            nextSide(mini);
            checkSortingEnd(mini);
        },
        lives(mini, { side, amount }) {
            const s = at(mini.sides, side);
            if (mini.phase !== 'play') fail('Das Spiel ist schon vorbei.');
            if (![1, -1].includes(amount)) fail('Ungültige Anzahl Leben.');
            setLives(mini, s, s.lives + amount);
            if (!mini.sides[mini.turn].lives) nextSide(mini);
            checkSortingEnd(mini);
        },
        turn(mini, { side }) {
            if (mini.phase !== 'play' || at(mini.sides, side).lives <= 0) fail('Wer ausgeschieden ist, kann nicht dran sein.');
            mini.turn = side;
        },
        finish(mini) { mini.phase = 'end'; },
    },
    /** Wer noch lebt, teilt sich Platz 1. Danach zählt, wer später ausgeschieden ist. */
    standings: (mini) => rank(mini.sides.map((s) => ({
        name: s.name, members: mini.inTeams ? s.players : [], score: s.out ?? Infinity,
    })), () => ''),
    view(mini) {
        const { question, pool, line, sides, maxLives, participants, turn, phase, inTeams } = mini;
        return {
            phase, question, pool, line, sides, maxLives, participants, turn, inTeams,
            standings: phase === 'end' ? SORTING.standings(mini) : null,
        };
    },
    gmView: (mini) => ({ standings: SORTING.standings(mini) }),
    result: (mini) => SORTING.standings(mini),
};

// --- Finalrunde --------------------------------------------------------------

const FINALE = {
    title: 'Finalrunde',
    create(input, names) {
        const finalists = list(input.finalists).filter((n) => names.includes(n));
        if (new Set(finalists).size !== 2 || finalists.length !== 2) fail('Wähle zwei verschiedene Finalisten aus.');
        const questions = texts(input.questions, 500);
        if (!questions.length) fail('Trag mindestens eine Frage ein.');
        if (questions.length > MAX_STEPS) fail(`Höchstens ${MAX_STEPS} Fragen sind möglich.`);
        return {
            participants: finalists, phase: 'first', latest: null,
            questions: questions.map((text) => ({ text, shown: false, answers: ['', ''], revealed: [false, false], right: [false, false] })),
        };
    },
    question: () => FINALE.title,
    actions: {
        phase(mini, { phase }) {
            if (!['first', 'second', 'resolve'].includes(phase)) fail('Unbekannter Abschnitt.');
            mini.phase = phase;
        },
        write(mini, { question, player, text }) {
            const q = at(mini.questions, question);
            at(mini.participants, player);
            q.answers[player] = cleanText(text, TEXT);
        },
        show(mini, { question, player = null, shown }) {
            if (mini.phase !== 'resolve') fail('Starte zuerst die Auflösung.');
            const q = at(mini.questions, question);
            if (player === null) {
                q.shown = Boolean(shown);
                if (!q.shown) q.revealed = [false, false];
            } else {
                at(mini.participants, player);
                q.revealed[player] = Boolean(shown);
                if (shown) q.shown = true;
            }
            mini.latest = question;
        },
        mark(mini, { question, player, correct }) {
            const q = at(mini.questions, question);
            at(mini.participants, player);
            q.right[player] = Boolean(correct);
        },
    },
    /** Gezählt wird für alle erst, was auch aufgedeckt ist. */
    score: (mini, all = false) => [0, 1].map((p) => mini.questions.filter((q) => q.right[p] && (all || q.revealed[p])).length),
    view(mini) {
        const { phase, participants, questions, latest } = mini;
        const resolving = phase === 'resolve';
        return {
            phase, participants,
            current: resolving ? null : participants[phase === 'first' ? 0 : 1],
            score: resolving ? FINALE.score(mini) : null,
            latest: resolving ? latest : null,
            questions: resolving ? questions.map((q, i) => (q.shown ? {
                number: i + 1, text: q.text,
                answers: q.answers.map((text, p) => (q.revealed[p] ? { text, right: q.right[p] } : null)),
            } : null)).filter(Boolean) : [],
        };
    },
    gmView: (mini) => ({ score: FINALE.score(mini, true) }),
    result(mini) {
        const score = FINALE.score(mini, true);
        return rank(mini.participants.map((name, i) => ({ name, score: score[i] })), (n) => `${n} richtig`);
    },
};

const MINIGAMES = { ASSOCIATION, WHO_WOULD, TOP_ANSWERS, SORTING, FINALE };

/** Nimmt einen entfernten Kandidaten aus dem laufenden Spiel. */
function dropPlayer(mini, name) {
    if (mini.questions) return; // Im Finale bleiben beide Namen stehen.
    mini.participants = mini.participants.filter((n) => n !== name);
    for (const group of [...(mini.teams || []), ...(mini.sides || [])]) group.players = group.players.filter((n) => n !== name);
    if (!mini.sides || mini.phase !== 'play') return;
    for (const side of mini.sides) if (!side.players.length && side.lives > 0) setLives(mini, side, 0);
    if (!mini.sides[mini.turn].lives) nextSide(mini);
    checkSortingEnd(mini);
}

module.exports = { MINIGAMES, dropPlayer };
