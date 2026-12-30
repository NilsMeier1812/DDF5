'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, youtubeId } = require('../src/game');

function gameWith(...names) {
    const game = new Game('game_test');
    for (const n of names) game.verify(n, game.players.get(game.createPlayer(n)).code);
    return game;
}
const start = (game, type, extra = {}) => game.startQuestion({ type, question: 'F?', ...extra });

test('Lösung und Antworten bleiben bis zur Auflösung geheim', () => {
    const game = gameWith('Anna', 'Ben');
    start(game, 'MATCHING', { pairs: [{ left: 'A', right: '1' }, { left: 'B', right: '2' }] });
    game.submitAnswer('Anna', { A: '1', B: '2' });
    const before = game.publicView();
    assert.equal(before.round.correctAnswer, null);
    assert.equal(before.round.pairs, undefined);
    assert.equal(before.players[0].answer, null);
    assert.ok(!JSON.stringify(before).includes(game.players.get('Anna').code));
    game.reveal();
    assert.deepEqual(game.publicView().round.correctAnswer, { A: '1', B: '2' });
    assert.deepEqual(game.publicView().players[0].answer, { A: '1', B: '2' });
});

test('Die Antwort 0 wird gezählt und archiviert', () => {
    const game = gameWith('Anna');
    start(game, 'ESTIMATE', { min: '0', max: '10', correctAnswer: '0' });
    game.submitAnswer('Anna', 0);
    const record = game.finishRound();
    assert.equal(record.questions[0].answers.Anna, 0);
    assert.equal(record.questions[0].correctAnswer, 0);
});

test('Schätzungen: Komma erlaubt, Bereich wird geprüft', () => {
    const game = gameWith('Anna');
    assert.throws(() => start(game, 'ESTIMATE', { min: 5, max: 1 }));
    assert.throws(() => start(game, 'ESTIMATE', { min: '', max: 1 }));
    assert.throws(() => start(game, 'ESTIMATE', { min: 'x', max: '' }));
    assert.throws(() => start(game, 'ESTIMATE', { min: 0, max: 5, correctAnswer: 9 }));
    start(game, 'ESTIMATE', { min: 0, max: 5, correctAnswer: '3,5' });
    assert.equal(game.round.correctAnswer, 3.5);
    assert.throws(() => game.submitAnswer('Anna', 6));
});

test('Ungültige Antworten werden abgelehnt', () => {
    const game = gameWith('Anna', 'Ben');
    start(game, 'MC', { options: ['x', 'y'], correctAnswer: ['x'] });
    for (const bad of ['x', ['z'], []]) assert.throws(() => game.submitAnswer('Anna', bad));
    start(game, 'SEQUENCE', { options: ['x', 'y'] });
    assert.throws(() => game.submitAnswer('Anna', ['x', 'x']));
    start(game, 'PLAYER_VOTE');
    game.submitAnswer('Anna', 'Anna');
    game.changeLives('Ben', -5);
    assert.throws(() => game.submitAnswer('Anna', 'Ben'));
    assert.throws(() => game.submitAnswer('Ben', 'Anna'));
});

test('Doppelte Stimmen zählen doppelt', () => {
    const game = gameWith('Anna', 'Ben', 'Cem');
    start(game, 'PLAYER_VOTE', { powerVoter: ['Anna'] });
    game.submitAnswer('Anna', 'Ben');
    game.submitAnswer('Ben', 'Cem');
    game.reveal();
    assert.deepEqual(game.publicView().round.tally, [{ name: 'Ben', votes: 2 }, { name: 'Cem', votes: 1 }]);
});

test('Einzelnes Aufdecken zeigt nur diese Antwort und keine Lösung', () => {
    const game = gameWith('Anna', 'Ben');
    start(game, 'TEXT', { correctAnswer: 'geheim' });
    game.submitAnswer('Anna', 'a');
    game.submitAnswer('Ben', 'b');
    assert.throws(() => game.revealSingle('Anna'));
    game.setOpen(false);
    game.revealSingle('Anna');
    const view = game.publicView();
    assert.deepEqual(view.players.map((p) => p.answer), ['a', null]);
    assert.equal(view.round.correctAnswer, null);
    game.setOpen(true);
    assert.deepEqual(game.publicView().players.map((p) => p.answer), [null, null]);
});

test('Abstimmung: Spieler sehen nur die Auszählung', () => {
    const game = gameWith('Anna', 'Ben', 'Cem');
    start(game, 'PLAYER_VOTE');
    game.submitAnswer('Anna', 'Ben');
    game.submitAnswer('Cem', 'Ben');
    game.setOpen(false);
    game.revealSingle('Anna');
    assert.deepEqual(game.publicView().round.tally, [{ name: 'Ben', votes: 1 }]);
    game.reveal();
    assert.ok(game.publicView().players.every((p) => p.answer === null));
    assert.equal(game.gmView().players[0].answer, 'Ben');
    start(game, 'TEXT');
    assert.equal(game.publicView().history.length, 0);
    assert.equal(game.gmView().history.length, 1);
});

test('Bild und Text bleiben verborgen, bis sie gezeigt werden', () => {
    const game = gameWith('Anna');
    start(game, 'TEXT', { image: '/media/abc' });
    game.setDisplay({ text: false });
    assert.equal(game.publicView().round.image, null);
    assert.equal(game.publicView().round.hasHiddenImage, true);
    assert.equal(game.publicView().round.question, null);
    game.setDisplay({ image: true, text: true });
    assert.equal(game.publicView().round.image, '/media/abc');
    assert.equal(game.publicView().round.question, 'F?');
});

test('Gesperrte Eingabe nimmt keine Antworten an', () => {
    const game = gameWith('Anna');
    start(game, 'LIST', { answerCount: '3' });
    game.setDisplay({ blocked: true });
    assert.throws(() => game.submitAnswer('Anna', ['a']));
    game.setDisplay({ blocked: false });
    assert.throws(() => game.submitAnswer('Anna', ['', ' ']));
    game.submitAnswer('Anna', ['a', '', 'b', 'zu viel']);
    assert.deepEqual(game.players.get('Anna').answer, ['a', 'b']);
});

test('Info und Video: keine Antworten, kein Archiv', () => {
    const game = gameWith('Anna', 'Ben');
    start(game, 'INFO', { question: 'Regeln' });
    assert.throws(() => game.reveal());
    assert.throws(() => game.submitAnswer('Anna', 'x'));
    assert.throws(() => start(game, 'VIDEO_STREAM', { video: 'https://example.com' }));
    start(game, 'VIDEO_STREAM', { video: 'https://youtu.be/dQw4w9WgXcQ?t=4' });
    assert.equal(game.finishRound(), null);
});

test('YouTube-Links', () => {
    for (const url of ['https://www.youtube.com/watch?t=1&v=dQw4w9WgXcQ', 'youtu.be/dQw4w9WgXcQ', 'https://m.youtube.com/live/dQw4w9WgXcQ?si=x', 'https://youtube.com/shorts/dQw4w9WgXcQ']) {
        assert.equal(youtubeId(url), 'dQw4w9WgXcQ', url);
    }
    for (const url of ['', 'https://evil.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/watch?v=kurz']) assert.equal(youtubeId(url), null, url);
});

test('Stechen: nur die Zielgruppe antwortet, auch wenn jemand daraus entfernt wird', () => {
    const game = gameWith('Anna', 'Ben', 'Cem');
    assert.throws(() => start(game, 'ESTIMATE', { min: 0, max: 9, targetPlayers: ['Ben'] }));
    start(game, 'ESTIMATE', { min: 0, max: 9, targetPlayers: ['Ben', 'Cem'] });
    game.submitAnswer('Cem', 3);
    assert.throws(() => game.submitAnswer('Anna', 5));
    game.removePlayer('Ben');
    game.removePlayer('Cem');
    assert.throws(() => game.submitAnswer('Anna', 5));
});

test('Stechen gibt es nur bei Schätzen und Abstimmung', () => {
    const game = gameWith('Anna', 'Ben');
    start(game, 'TEXT', { targetPlayers: ['Ben'] });
    assert.ok(game.canAnswer('Anna'));
});

test('Stechen im Voting: alle Lebenden wählen zwischen den Ausgewählten', () => {
    const game = gameWith('Anna', 'Ben', 'Cem', 'Dora');
    game.changeLives('Dora', -3);
    assert.throws(() => start(game, 'PLAYER_VOTE', { targetPlayers: ['Ben', 'Dora'] }));
    start(game, 'PLAYER_VOTE', { targetPlayers: ['Ben', 'Cem'] });
    assert.throws(() => game.submitAnswer('Ben', 'Anna'));
    assert.throws(() => game.submitAnswer('Dora', 'Ben'));
    game.submitAnswer('Anna', 'Ben');
    game.submitAnswer('Ben', 'Ben');
    game.submitAnswer('Cem', 'Ben');
    game.reveal();
    assert.deepEqual(game.tally(), [{ name: 'Ben', votes: 3 }]);
});

test('Eine fehlerhafte Frage lässt die laufende unberührt', () => {
    const game = gameWith('Anna');
    start(game, 'TEXT');
    game.submitAnswer('Anna', 'hallo');
    assert.throws(() => start(game, 'MC', { options: ['x'] }));
    assert.equal(game.round.type, 'TEXT');
    assert.equal(game.history.length, 0);
    assert.equal(game.players.get('Anna').answer, 'hallo');
});

test('Namen: Schreibweise, Duplikate und reservierte Namen', () => {
    const game = gameWith('Anna');
    assert.equal(game.announce(' anna ').name, 'Anna');
    assert.throws(() => game.createPlayer('ANNA'));
    assert.throws(() => game.createPlayer('__proto__'));
    assert.throws(() => game.createPlayer('  '));
    assert.equal(game.createPlayer('constructor'), 'constructor');
    assert.equal(game.createPlayer("O'Brien <b>"), "O'Brien <b>");
});

test('Leben bleiben zwischen 0 und 5', () => {
    const game = gameWith('Anna');
    game.changeLives('Anna', 9);
    assert.equal(game.players.get('Anna').lives, 5);
    game.changeLives('Anna', -9);
    assert.equal(game.players.get('Anna').lives, 0);
});

test('Runde ohne Fragen wird nicht archiviert', () => {
    const game = gameWith('Anna');
    assert.equal(game.finishRound(), null);
    assert.equal(game.roundNumber, 1);
});

test('Spielstände der alten Version lassen sich laden', () => {
    const game = Game.fromData('game_1', {
        players: { Anna: { code: '1234', lives: 2, hasAnswered: true, answer: 'x', connected: true, isVerified: true } },
        currentRound: { type: 'MC', question: 'Alt', options: ['x', 'y'], correctAnswer: 'x', answeringOpen: true, revealed: false },
        sessionHistory: [{ question: 'q', type: 'TEXT', correctAnswer: null, answers: {} }],
        globalRoundCounter: 4,
    });
    assert.ok(game.round.id);
    assert.deepEqual(game.round.correctAnswer, ['x']);
    assert.deepEqual(game.players.get('Anna').answer, ['x']);
    assert.ok(game.started);
    assert.equal(game.roundNumber, 4);
    assert.ok(game.canAnswer('Anna'));
    assert.deepEqual(Game.fromData('game_1', game.toData()).toData(), game.toData());
});

test('Multiple Choice: mehrere Antworten und Lösungen', () => {
    const game = gameWith('Anna');
    start(game, 'MC', { options: ['x', 'y', 'z'], correctAnswer: ['z', 'x', 'fremd'] });
    assert.deepEqual(game.round.correctAnswer, ['x', 'z']);
    game.submitAnswer('Anna', ['y', 'x', 'x']);
    assert.deepEqual([...game.players.get('Anna').answer].sort(), ['x', 'y']);
});

test('Zuordnen: jeder Begriff gehört zu genau einem anderen', () => {
    const game = gameWith('Anna');
    assert.throws(() => start(game, 'MATCHING', { pairs: [{ left: 'A', right: '1' }, { left: 'B', right: '1' }] }));
    start(game, 'MATCHING', { pairs: [{ left: 'A', right: '1' }, { left: 'B', right: '2' }] });
    assert.throws(() => game.submitAnswer('Anna', { A: '1', B: '1' }));
    assert.throws(() => game.submitAnswer('Anna', { A: '1' }));
    game.submitAnswer('Anna', { A: '2', B: '1' });
});

test('Schätzen ohne Bereich nimmt nur ganze Zahlen', () => {
    const game = gameWith('Anna');
    start(game, 'ESTIMATE', { min: '', max: '', correctAnswer: '1500', question: '' });
    assert.equal(game.round.question, 'Schätze:');
    assert.equal(game.publicView().round.min, null);
    assert.throws(() => game.submitAnswer('Anna', 1.5));
    game.submitAnswer('Anna', -2000);
    assert.equal(game.players.get('Anna').answer, -2000);
});

test('Alle Antworten aufdecken lässt die Lösung geheim', () => {
    const game = gameWith('Anna', 'Ben', 'Cem');
    start(game, 'TEXT', { correctAnswer: 'geheim' });
    game.submitAnswer('Anna', 'a');
    game.submitAnswer('Ben', 'b');
    assert.throws(() => game.revealAnswers());
    game.setOpen(false);
    game.revealSingle('Ben');
    game.revealAnswers();
    const view = game.publicView();
    assert.deepEqual(view.players.map((p) => p.answer), ['a', 'b', null]);
    assert.equal(view.round.correctAnswer, null);
    start(game, 'PLAYER_VOTE');
    assert.equal(game.publicView().history[0].correctAnswer, null);
});

test('Häkchen: erst nach der Auflösung, für alle sichtbar und im Verlauf', () => {
    const game = gameWith('Anna', 'Ben');
    start(game, 'LIST', { answerCount: 2, correctAnswer: ['a', 'b', 'c', 'a', ' '] });
    assert.deepEqual(game.round.correctAnswer, ['a', 'b', 'c']);
    game.submitAnswer('Anna', ['c', 'x']);
    assert.throws(() => game.setMark('Anna', { item: 0, correct: true }));
    game.reveal();
    assert.throws(() => game.setMark('Anna', { item: 2, correct: true }));
    assert.throws(() => game.setMark('Ben', { item: 0, correct: true }));
    game.setMark('Anna', { item: 1, correct: true });
    game.setMark('Anna', { item: 0, correct: true });
    game.setMark('Anna', { item: 1, correct: false });
    assert.deepEqual(game.publicView().round.marks, { Anna: [0] });
    start(game, 'TEXT');
    game.submitAnswer('Ben', 'b');
    game.reveal();
    game.setMark('Ben', { correct: true });
    start(game, 'PLAYER_VOTE');
    const [list, text] = game.publicView().history;
    assert.deepEqual([list.marks, list.answerCount, list.correctAnswer], [{ Anna: [0] }, 2, ['a', 'b', 'c']]);
    assert.deepEqual(text.marks, { Ben: true });
});

test('Platzierungen sind sofort sichtbar, dürfen doppelt sein und lassen sich ändern', () => {
    const game = gameWith('Anna', 'Ben', 'Cem');
    for (const bad of [{}, { Anna: '0' }, { Anna: '1,5' }, { Anna: 'x' }]) {
        assert.throws(() => start(game, 'OFFLINE_RESULTS', { placements: bad }));
    }
    start(game, 'OFFLINE_RESULTS', { placements: { Anna: '1', Ben: '1', Cem: '' } });
    assert.deepEqual(game.publicView().players.map((p) => p.answer), [1, 1, null]);
    assert.throws(() => game.submitAnswer('Cem', 2));
    game.changePlacements({ Anna: '2', Cem: '1' });
    assert.deepEqual(game.publicView().players.map((p) => p.answer), [2, null, 1]);
    assert.deepEqual(game.finishRound().questions[0].answers, { Anna: 2, Cem: 1 });
});

test('Info mit Link, Verstecken führt zurück zum Warten', () => {
    const game = gameWith('Anna');
    for (const link of ['javascript:alert(1)', 'nur text']) assert.throws(() => start(game, 'INFO', { link }), link);
    assert.equal(game.started, false);
    start(game, 'INFO', { link: 'example.com/regeln' });
    assert.equal(game.started, true);
    assert.equal(game.publicView().round.link, 'https://example.com/regeln');
    game.setDisplay({ hidden: true });
    const { round } = game.publicView();
    assert.deepEqual([round.hidden, round.link, round.question], [true, null, null]);
    assert.equal(game.gmView().round.link, 'https://example.com/regeln');
    start(game, 'TEXT');
    game.setDisplay({ hidden: true });
    assert.equal(game.publicView().round.hidden, false);
});

test('Countdown: nur bei offener Abgabe, endet mit dem Schließen', () => {
    const game = gameWith('Anna');
    assert.throws(() => game.setCountdown(30));
    start(game, 'TEXT');
    for (const bad of ['', 'x', 2, 7.5, 9999]) assert.throws(() => game.setCountdown(bad), String(bad));
    assert.equal(game.publicView().round.remaining, null);
    game.setCountdown('30');
    assert.ok(game.publicView().round.remaining > 29000);
    game.setCountdown(null);
    assert.equal(game.publicView().round.remaining, null);
    game.setCountdown(30);
    game.setOpen(false);
    game.setOpen(true);
    assert.equal(game.publicView().round.remaining, null);
});
