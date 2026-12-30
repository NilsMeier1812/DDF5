'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { io } = require('socket.io-client');
const { createApp } = require('../src/app');
const { FileStorage, Saver } = require('../src/storage');

const ARCHIVE = 'game_archiv';

async function setup(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ddf5-test-'));
    const storage = new FileStorage(dir);
    const boot = async () => {
        const app = await createApp({ storage, gmPassword: 'geheim', archiveGameId: ARCHIVE, saverOptions: { delay: 5 } });
        await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
        return { ...app, url: `http://127.0.0.1:${app.server.address().port}` };
    };
    const ctx = { storage, app: await boot(), sockets: [] };
    ctx.restart = async () => { await ctx.app.close(); ctx.app = await boot(); };
    ctx.client = async () => {
        const s = io(ctx.app.url, { forceNew: true, reconnection: false });
        ctx.sockets.push(s);
        s.on('state', (v) => { s.state = v; });
        s.on('gm:state', (v) => { s.gm = v; });
        s.on('session:ended', (v) => { s.ended = v; });
        s.ask = (event, data) => s.timeout(2000).emitWithAck(event, data);
        s.act = (type, data) => s.ask('gm:action', { type, ...data });
        await new Promise((r) => { s.on('connect', r); });
        return s;
    };
    ctx.gm = async () => {
        const s = await ctx.client();
        s.token = (await s.ask('gm:login', { password: 'geheim' })).token;
        return s;
    };
    ctx.player = async (name) => {
        const s = await ctx.client();
        await s.ask('player:join', { name });
        s.code = ctx.app.state.game.players.get(name).code;
        assert.equal((await s.ask('player:join', { name, code: s.code })).joined, true);
        return s;
    };
    t.after(async () => {
        for (const s of ctx.sockets) s.disconnect();
        await ctx.app.close();
        await fs.rm(dir, { recursive: true, force: true });
    });
    return ctx;
}

async function until(check) {
    for (let i = 0; i < 100; i++) {
        if (check()) return;
        await new Promise((r) => { setTimeout(r, 10); });
    }
    assert.fail(`Zeitüberschreitung: ${check}`);
}

test('Ohne Anmeldung gibt es weder Gamemaster-Rechte noch Spielstand', async (t) => {
    const ctx = await setup(t);
    const anna = await ctx.player('Anna');
    const stranger = await ctx.client();
    assert.equal((await stranger.act('reset')).ok, false);
    assert.equal((await anna.act('lives', { name: 'Anna', amount: 2 })).ok, false);
    assert.equal((await stranger.ask('gm:login', { password: 'admin' })).ok, false);
    const joined = await stranger.ask('player:join', { name: 'Anna' });
    assert.equal(joined.joined, false);
    assert.equal(JSON.stringify(joined).includes(anna.code), false);
    assert.equal((await stranger.ask('player:answer', { roundId: ctx.app.state.game.round.id, answer: 'x' })).ok, false);
    assert.equal(stranger.state, undefined);
    assert.equal(stranger.gm, undefined);
});

test('Codes lassen sich nicht durchprobieren', async (t) => {
    const ctx = await setup(t);
    const s = await ctx.client();
    await s.ask('player:join', { name: 'Anna' });
    for (let i = 0; i < 8; i++) assert.equal((await s.ask('player:join', { name: 'Anna', code: '0000' })).wrongCode, true);
    const { code } = ctx.app.state.game.players.get('Anna');
    assert.equal((await s.ask('player:join', { name: 'Anna', code })).ok, false);
});

test('Eine Frage von Start bis Archiv, mit Neustart dazwischen', async (t) => {
    const ctx = await setup(t);
    const gm = await ctx.gm();
    const anna = await ctx.player('Anna');
    assert.equal((await gm.act('start', { question: { type: 'MC', question: 'F?', options: ['a', 'b'], correctAnswer: ['a'] } })).ok, true);
    await until(() => anna.state?.round.type === 'MC');
    assert.equal(anna.state.round.correctAnswer, null);
    assert.equal((await anna.ask('player:answer', { roundId: anna.state.round.id, answer: ['a'] })).ok, true);
    await until(() => gm.gm.players[0].answer?.[0] === 'a');
    assert.equal((await gm.act('close')).ok, true);
    assert.equal((await anna.ask('player:answer', { roundId: anna.state.round.id, answer: ['b'] })).ok, false);

    const { token } = gm;
    await ctx.restart();
    const gm2 = await ctx.client();
    assert.equal((await gm2.ask('gm:login', { token })).ok, true);
    assert.deepEqual(ctx.app.state.game.players.get('Anna').answer, ['a']);
    assert.equal((await gm2.act('mark', { name: 'Anna', correct: true })).ok, false);
    assert.equal((await gm2.act('revealAnswers')).ok, true);
    assert.equal((await gm2.act('reveal')).ok, true);
    assert.equal((await gm2.act('mark', { name: 'Anna', correct: true })).ok, true);
    assert.equal((await gm2.act('finishRound')).ok, true);
    assert.equal((await gm2.act('finishRound')).ok, false);
    const { id } = ctx.app.state.game;
    await until(() => ctx.app.state.game.roundNumber === 2);
    await ctx.restart();
    const archive = await ctx.storage.loadArchive(id);
    assert.equal(archive.rounds.length, 1);
    assert.deepEqual(archive.rounds[0].questions[0].answers.Anna, ['a']);
    assert.deepEqual(archive.rounds[0].questions[0].marks, { Anna: true });
});

test('Neues Spiel und Entfernen melden Spieler ab', async (t) => {
    const ctx = await setup(t);
    const gm = await ctx.gm();
    const anna = await ctx.player('Anna');
    const ben = await ctx.player('Ben');
    await gm.act('removePlayer', { name: 'Ben' });
    await until(() => ben.ended?.reason === 'removed');
    const before = ctx.app.state.game.id;
    await gm.act('reset');
    await until(() => anna.ended?.reason === 'new-game');
    assert.notEqual(ctx.app.state.game.id, before);
    assert.equal(ctx.app.state.game.players.size, 0);
});

test('Verbindungsabbruch wird angezeigt', async (t) => {
    const ctx = await setup(t);
    const gm = await ctx.gm();
    const anna = await ctx.player('Anna');
    await until(() => gm.gm.players[0]?.connected === true);
    anna.disconnect();
    await until(() => gm.gm.players[0].connected === false);
});

test('Medien: nur mit Anmeldung, nur erlaubte Formate, mit Range-Anfragen', async (t) => {
    const ctx = await setup(t);
    const gm = await ctx.gm();
    const upload = (kind, type, token) => fetch(`${ctx.app.url}/api/media/${kind}`, {
        method: 'POST', headers: { 'content-type': type, 'x-gm-token': token }, body: Buffer.from('0123456789'),
    });
    assert.equal((await upload('audio', 'audio/mpeg', 'falsch')).status, 401);
    assert.equal((await upload('image', 'image/svg+xml', gm.token)).status, 400);
    const { url } = await (await upload('audio', 'audio/mpeg', gm.token)).json();
    assert.equal((await gm.act('start', { question: { type: 'TEXT', question: 'Hör', audio: url } })).ok, true);
    const part = await fetch(ctx.app.url + url, { headers: { range: 'bytes=2-4' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-type'), 'audio/mpeg');
    assert.equal(await part.text(), '234');
    assert.equal((await gm.act('start', { question: { type: 'TEXT', question: 'x', image: 'javascript:alert(1)' } })).ok, false);
    await gm.act('finishRound');
    await until(() => ctx.app.state.game.round.type === 'WAITING');
    assert.equal((await fetch(ctx.app.url + url)).status, 404);
});

test('Archiv zeigt nur das freigegebene Spiel und keine Codes', async (t) => {
    const ctx = await setup(t);
    await ctx.storage.saveGame(ARCHIVE, { players: { Anna: { code: '9876', lives: 1 } } });
    await ctx.storage.addRound(ARCHIVE, { roundId: 1, playerLives: { Anna: 1 }, questions: [] });
    const text = await (await fetch(`${ctx.app.url}/api/archive`)).text();
    assert.equal(JSON.parse(text).rounds.length, 1);
    assert.equal(text.includes('9876'), false);
    for (const p of ['/', '/gm', '/p/Anna', '/stats', '/healthz']) assert.equal((await fetch(ctx.app.url + p)).status, 200);
    assert.equal((await fetch(`${ctx.app.url}/nix`)).status, 404);
});

test('Datenbank-Ausfall beim Start ersetzt das laufende Spiel nicht', async () => {
    let written = false;
    const storage = {
        getActiveGameId: async () => { throw new Error('nicht erreichbar'); },
        saveGame: async () => { written = true; },
        setActiveGameId: async () => { written = true; },
    };
    await assert.rejects(createApp({ storage, gmPassword: 'x', archiveGameId: ARCHIVE }));
    assert.equal(written, false);
});

test('Speichern wird nach einem Fehler wiederholt', async () => {
    let calls = 0;
    const saver = new Saver({ saveGame: async () => { if (++calls < 3) throw new Error('kurz weg'); } }, { delay: 1, retryDelay: 1 });
    saver.save({ id: 'a', toData: () => ({}) });
    saver.save({ id: 'a', toData: () => ({}) });
    await saver.flush();
    assert.equal(calls, 3);
});

test('Der Countdown schließt die Abgabe, auch nach einem Neustart', async (t) => {
    const ctx = await setup(t);
    const gm = await ctx.gm();
    const anna = await ctx.player('Anna');
    assert.equal((await anna.act('countdown', { seconds: 30 })).ok, false);
    await gm.act('start', { question: { type: 'TEXT', question: 'F?' } });
    assert.equal((await gm.act('countdown', { seconds: 30 })).ok, true);
    await until(() => anna.state?.round.remaining > 29000);
    // Verkürzt, damit der Test nicht 30 Sekunden wartet.
    ctx.app.state.game.round.deadline = Date.now() + 150;
    await gm.act('display', { text: true });
    await until(() => anna.state.round.answeringOpen === false);
    assert.equal((await anna.ask('player:answer', { roundId: anna.state.round.id, answer: 'x' })).ok, false);

    await gm.act('reopen');
    await gm.act('countdown', { seconds: 30 });
    ctx.app.state.game.round.deadline = Date.now() + 400;
    await gm.act('display', { text: true });
    await ctx.restart();
    assert.equal(ctx.app.state.game.round.answeringOpen, true);
    await until(() => ctx.app.state.game.round.answeringOpen === false);
});

test('Nur der Gamemaster steuert das Video', async (t) => {
    const ctx = await setup(t);
    const gm = await ctx.gm();
    const anna = await ctx.player('Anna');
    const seen = [];
    anna.on('video', (cue) => seen.push(cue));
    await gm.act('start', { question: { type: 'VIDEO_STREAM', video: 'https://youtu.be/dQw4w9WgXcQ' } });
    await until(() => anna.state?.videoCue?.playing === true);
    const roundId = anna.state.round.id;
    assert.equal((await anna.act('video', { roundId, playing: false, position: 1 })).ok, false);
    await gm.act('video', { roundId: 'alt', playing: false, position: 1 });
    await gm.act('video', { roundId, playing: false, position: -1 });
    await gm.act('video', { roundId, playing: false, position: 42 });
    await until(() => seen.length > 0);
    assert.deepEqual(seen, [{ playing: false, position: 42 }]);
    const late = await ctx.player('Ben');
    await until(() => late.state);
    assert.deepEqual(late.state.videoCue, { playing: false, position: 42 });
    assert.deepEqual(gm.gm.videoCue, { playing: false, position: 42 });
});
