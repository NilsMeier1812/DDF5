'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Game } = require('../src/game');

function gameWith(...names) {
    const game = new Game('game_test');
    for (const n of names) game.verify(n, game.players.get(game.createPlayer(n)).code);
    return game;
}
const start = (game, type, extra) => game.startQuestion({ type, ...extra });
const act = (game, action, data = {}) => game.miniAction({ action, ...data });
const teams = (...groups) => groups.map((players) => ({ players }));
const mini = (game) => game.publicView().round.mini;
/** Wie nach einem Neustart: Der Spielstand muss sich als JSON speichern lassen. */
const reload = (game) => Game.fromData(game.id, JSON.parse(JSON.stringify(game.toData())));

/** Firestore lehnt undefined und direkt verschachtelte Listen ab. */
function assertStorable(value, path = 'data') {
    assert.notEqual(value, undefined, path);
    if (Array.isArray(value)) value.forEach((v, i) => { assert.ok(!Array.isArray(v), `${path}[${i}]`); assertStorable(v, `${path}[${i}]`); });
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) assertStorable(v, `${path}.${k}`);
}

test('Teams: ungleich groß erlaubt, leer oder doppelt nicht', () => {
    const game = gameWith('A', 'B', 'C');
    for (const bad of [undefined, teams(['A', 'B', 'C']), teams(['A'], []), teams(['A', 'B'], ['B', 'C'])]) {
        assert.throws(() => start(game, 'ASSOCIATION', { teams: bad }));
    }
    start(game, 'ASSOCIATION', { teams: teams(['A', 'B'], ['C']) });
    assert.deepEqual(mini(game).teams.map((t) => t.name), ['Team 1', 'Team 2']);
});

test('Assoziationsspiel: Antworten bleiben bis zur Präsentation geheim', () => {
    let game = gameWith('A', 'B', 'C', 'D');
    start(game, 'ASSOCIATION', { teams: teams(['A', 'B'], ['C']), prompts: ['Eine Farbe', 'Ein Tier'] });
    assert.throws(() => game.submitAnswer('A', 'x'));
    act(game, 'ask', { prompt: 'Eine Farbe' });
    const first = game.round.id;
    assert.deepEqual(game.round.mini.queue, ['Ein Tier']);
    game.submitAnswer('A', 'Rot');
    game.submitAnswer('B', 'rot');
    assert.throws(() => game.submitAnswer('D', 'Rot'), 'D ist in keinem Team');
    assert.equal(game.publicView().round.question, 'Eine Farbe');
    assert.ok(!JSON.stringify(game.publicView()).includes('Rot'));
    act(game, 'ask', { prompt: 'Ein Tier' });
    assert.notEqual(game.round.id, first);
    assert.equal(game.players.get('A').hasAnswered, false);
    game = reload(game);
    game.submitAnswer('C', 'Hund');
    act(game, 'results');
    assert.throws(() => game.submitAnswer('A', 'Hund'));
    act(game, 'mark', { step: 0, team: 0, correct: true });
    assert.deepEqual(mini(game).steps, []);
    act(game, 'show', { step: 0, shown: true });
    assert.deepEqual(mini(game).steps, [{ prompt: 'Eine Farbe', answers: { A: 'Rot', B: 'rot' }, right: [0] }]);
    assert.deepEqual(mini(game).scores, [1, 0]);
    start(game, 'PLAYER_VOTE');
    assert.deepEqual(game.publicView().history[0].result, [
        { place: null, name: 'Team 1', members: ['A', 'B'], value: '1 von 2 Kategorien' },
        { place: null, name: 'Team 2', members: ['C'], value: '0 von 2 Kategorien' },
    ]);
    assertStorable(game.toData());
});

test('Wer würde: Punkte für die geschätzte Zahl der Ja-Stimmen', () => {
    const game = gameWith('A', 'B', 'C', 'D');
    start(game, 'WHO_WOULD', {});
    act(game, 'ask', { prompt: 'Ich bin sportlich' });
    for (const bad of ['ja', { yes: true }, { yes: 'ja', guess: 1 }, { yes: true, guess: 1.5 }, { yes: true, guess: 5 }]) {
        assert.throws(() => game.submitAnswer('A', bad));
    }
    game.submitAnswer('A', { yes: true, guess: 2 });
    game.submitAnswer('B', { yes: true, guess: '1' });
    game.submitAnswer('C', { yes: false, guess: 4 });
    assert.equal(mini(game).outcome, null);
    act(game, 'resolve');
    assert.deepEqual(mini(game).outcome, {
        yes: 2, rows: [{ name: 'A', guess: 2, points: 3 }, { name: 'B', guess: 1, points: 1 }, { name: 'C', guess: 4, points: 0 }],
    });
    assert.throws(() => game.setOpen(true));
    act(game, 'results');
    assert.deepEqual(mini(game).standings.map((r) => [r.place, r.name, r.value]), [
        [1, 'A', '3 Punkte'], [2, 'B', '1 Punkt'], [3, 'C', '0 Punkte'], [3, 'D', '0 Punkte'],
    ]);
    assertStorable(game.toData());
});

const categories = [
    { title: 'Obst', answers: [{ text: 'Apfel', points: 40 }, { text: 'Birne', points: '20' }, { text: '', points: '' }] },
    { title: 'Tiere', answers: [{ text: 'Hund', points: 50 }, { text: 'Katze', points: 30 }] },
];

test('Häufigste Antwort: drei Fehler, dann darf geklaut werden', () => {
    const game = gameWith('A', 'B', 'C');
    for (const bad of [[], [{ title: '', answers: categories[0].answers }], [{ title: 'X', answers: [{ text: 'a', points: 'viel' }] }]]) {
        assert.throws(() => start(game, 'TOP_ANSWERS', { teams: teams(['A'], ['B'], ['C']), categories: bad }));
    }
    start(game, 'TOP_ANSWERS', { teams: teams(['A'], ['B'], ['C']), categories });
    assert.deepEqual(mini(game).answers, [null, null]);
    assert.ok(!JSON.stringify(game.publicView()).includes('Apfel'));
    act(game, 'reveal', { answer: 0 });
    act(game, 'wrong', { rev: 1 });
    act(game, 'wrong', { rev: 1 }); // Doppelklick
    assert.equal(mini(game).strikes, 1);
    act(game, 'wrong');
    act(game, 'wrong');
    assert.deepEqual([mini(game).phase, mini(game).turn], ['steal', 1]);
    act(game, 'wrong');
    assert.equal(mini(game).turn, 2);
    act(game, 'reveal', { answer: 1 });
    assert.deepEqual([mini(game).phase, mini(game).winner, mini(game).scores], ['done', 2, [0, 0, 60]]);
    act(game, 'undo');
    act(game, 'wrong');
    assert.deepEqual([mini(game).winner, mini(game).scores], [0, [40, 0, 0]]);
    act(game, 'reveal', { answer: 1 });
    assert.deepEqual(mini(game).scores, [40, 0, 0]);
    act(game, 'next');
    assert.deepEqual([mini(game).turn, mini(game).strikes, game.round.question], [1, 0, 'Tiere']);
    act(game, 'reveal', { answer: 0 });
    act(game, 'reveal', { answer: 1 });
    assert.deepEqual(mini(game).scores, [40, 80, 0]);
    assertStorable(game.toData());
    act(game, 'next');
    assert.deepEqual(reload(game).finishRound().questions[0].result.map((r) => [r.place, r.name, r.value]), [
        [1, 'Team 2', '80 Punkte'], [2, 'Team 1', '40 Punkte'], [3, 'Team 3', '0 Punkte'],
    ]);
});

test('Einordnen: reihum, falsch kostet ein Leben, Platzierung nach Überlebensdauer', () => {
    const game = gameWith('A', 'B', 'C');
    const input = { question: 'Nach Geburtsdatum', given: 'Jesus', items: ['Cäsar', 'Darwin', 'Ronaldo'], lives: '1', order: ['B', 'A', 'C'] };
    assert.throws(() => start(game, 'SORTING', { ...input, items: ['Jesus'] }));
    assert.throws(() => start(game, 'SORTING', { ...input, order: ['A'] }));
    start(game, 'SORTING', input);
    act(game, 'place', { item: 'Ronaldo', index: 1 });
    assert.throws(() => act(game, 'place', { item: 'Ronaldo', index: 0 }));
    act(game, 'place', { item: 'Cäsar', index: 0 });
    assert.deepEqual(mini(game).line.map((l) => l.text), ['Cäsar', 'Jesus', 'Ronaldo']);
    assert.equal(mini(game).sides[mini(game).turn].name, 'C');
    act(game, 'wrong');
    act(game, 'wrong');
    assert.equal(mini(game).phase, 'end');
    assert.deepEqual(mini(game).standings.map((r) => [r.place, r.name]), [[1, 'A'], [2, 'B'], [3, 'C']]);
    act(game, 'undo');
    act(game, 'place', { item: 'Darwin', index: 2 });
    assert.deepEqual(mini(game).standings.map((r) => [r.place, r.name]), [[1, 'B'], [1, 'A'], [3, 'C']]);
    assertStorable(game.toData());
});

test('Einordnen in Teams, auch wenn ein Kandidat entfernt wird', () => {
    const game = gameWith('A', 'B', 'C', 'D');
    start(game, 'SORTING', { question: 'F', given: 'x', items: ['y', 'z'], lives: 2, teams: teams(['A', 'B'], ['C'], ['D']) });
    act(game, 'lives', { side: 0, amount: -1 });
    act(game, 'turn', { side: 1 });
    game.removePlayer('C');
    assert.equal(mini(game).turn, 2);
    assert.equal(mini(game).phase, 'play');
    game.removePlayer('D');
    assert.equal(mini(game).phase, 'end');
    assert.deepEqual(mini(game).standings[0], { place: 1, name: 'Team 1', members: ['A', 'B'], value: '' });
});

test('Finale: Fragen und Antworten bleiben bis zum Aufdecken geheim', () => {
    const game = gameWith('A', 'B');
    for (const finalists of [['A'], ['A', 'A'], ['A', 'X']]) assert.throws(() => start(game, 'FINALE', { finalists, questions: ['F1'] }));
    start(game, 'FINALE', { finalists: ['B', 'A'], questions: ['Frage eins', 'Frage zwei'] });
    act(game, 'write', { question: 0, player: 0, text: 'geheim' });
    assert.equal(mini(game).current, 'B');
    act(game, 'phase', { phase: 'second' });
    act(game, 'write', { question: 0, player: 1, text: 'auch geheim' });
    assert.equal(mini(game).current, 'A');
    assert.ok(!/geheim|Frage/.test(JSON.stringify(mini(game))));
    assert.throws(() => act(game, 'show', { question: 0, shown: true }));
    act(game, 'phase', { phase: 'resolve' });
    act(game, 'mark', { question: 0, player: 0, correct: true });
    act(game, 'show', { question: 0, shown: true });
    assert.deepEqual(mini(game).questions, [{ number: 1, text: 'Frage eins', answers: [null, null] }]);
    assert.deepEqual(mini(game).score, [0, 0]);
    act(game, 'show', { question: 0, player: 0, shown: true });
    assert.deepEqual(mini(game).questions[0].answers, [{ text: 'geheim', right: true }, null]);
    assert.deepEqual(mini(game).score, [1, 0]);
    assert.ok(!JSON.stringify(mini(game)).includes('auch geheim'));
    assertStorable(game.toData());
});

test('Normale Aktionen und Minispiele kommen sich nicht in die Quere', () => {
    const game = gameWith('A', 'B');
    assert.throws(() => act(game, 'ask', { prompt: 'x' }));
    start(game, 'WHO_WOULD', {});
    for (const fn of [() => game.reveal(), () => game.revealAnswers(), () => game.setOpen(true), () => act(game, 'constructor'), () => act(game, 'undo')]) assert.throws(fn);
    act(game, 'ask', { prompt: 'x' });
    game.setCountdown(30);
    game.setOpen(false);
    assert.throws(() => game.submitAnswer('A', { yes: true, guess: 1 }));
    game.setOpen(true);
    game.submitAnswer('A', { yes: true, guess: 1 });
    assert.equal(game.gmView().round.mini.undo, undefined);
});
