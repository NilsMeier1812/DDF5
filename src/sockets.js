'use strict';

const { Game, GameError } = require('./game');
const { AttemptLimiter } = require('./auth');

const GM_ROOM = 'gamemaster';
const PLAYER_ROOM = 'players';

/** Verbindet die Spiellogik mit den Socket-Verbindungen. */
function attachSockets(io, { state, saver, media, auth }) {
    const codeAttempts = new AttemptLimiter(8, 60_000);
    const gmAttempts = new AttemptLimiter(10, 60_000);
    let audio = null; // { playing, position, at }
    let countdown; // Timer, der die Abgabe schließt

    const allSockets = () => [...io.of('/').sockets.values()];

    function connectedNames() {
        return new Set(allSockets().map((s) => s.data.player).filter(Boolean));
    }

    const audioNow = () => audio && {
        playing: audio.playing,
        position: audio.position + (audio.playing ? (Date.now() - audio.at) / 1000 : 0),
    };

    function playerState(name, view) {
        const p = state.game.players.get(name);
        return {
            ...view,
            audio: audioNow(),
            you: { name, lives: p.lives, answer: p.answer, hasAnswered: p.hasAnswered, canAnswer: state.game.canAnswer(name) },
        };
    }

    function broadcast() {
        const connected = connectedNames();
        const view = state.game.publicView(connected);
        for (const s of allSockets()) {
            if (s.data.player && state.game.players.has(s.data.player)) s.emit('state', playerState(s.data.player, view));
        }
        io.to(GM_ROOM).emit('gm:state', state.game.gmView(connected));
    }

    /** Stellt den Timer passend zum Spielstand, auch nach einem Neustart des Servers. */
    function syncCountdown() {
        clearTimeout(countdown);
        const ms = state.game.remaining();
        if (ms === null) return;
        countdown = setTimeout(() => {
            if (state.game.remaining() === 0) {
                state.game.setOpen(false);
                changed();
            } else syncCountdown();
        }, ms);
    }

    function changed() {
        syncCountdown();
        saver.save(state.game);
        broadcast();
    }

    function endSession(filter, reason) {
        for (const s of allSockets()) {
            if (!(s.data.player || s.data.pending) || !filter(s)) continue;
            s.data.player = null;
            s.data.pending = null;
            s.leave(PLAYER_ROOM);
            s.emit('session:ended', { reason });
        }
    }

    function archiveRound() {
        const record = state.game.finishRound();
        if (record) saver.addRound(state.game.id, record);
        return Boolean(record);
    }

    const gmActions = {
        async start({ question = {} }) {
            const image = media.resolve(question.image);
            const sound = media.resolve(question.audio);
            state.game.startQuestion({ ...question, image, audio: sound });
            audio = sound ? { playing: false, position: 0, at: Date.now() } : null;
            changed();
            await media.keepOnly([image, sound]);
        },
        close() { state.game.setOpen(false); changed(); },
        reopen() { state.game.setOpen(true); changed(); },
        countdown({ seconds = null }) { state.game.setCountdown(seconds); changed(); },
        reveal() { state.game.reveal(); changed(); },
        revealAnswers() { state.game.revealAnswers(); changed(); },
        mark({ name, item, correct }) { state.game.setMark(name, { item, correct }); changed(); },
        revealSingle({ name }) { state.game.revealSingle(name); changed(); },
        display(options) { state.game.setDisplay(options); changed(); },
        placements({ placements }) { state.game.changePlacements(placements); changed(); },
        async finishRound() {
            if (!archiveRound()) throw new GameError('In dieser Runde gab es noch keine Frage.');
            audio = null;
            changed();
            await media.keepOnly([]);
        },
        lives({ name, amount }) { state.game.changeLives(name, amount); changed(); },
        createPlayer({ name }) {
            const created = state.game.createPlayer(name);
            changed();
            return { name: created, code: state.game.players.get(created).code };
        },
        removePlayer({ name }) {
            state.game.removePlayer(name);
            endSession((s) => s.data.player === name || s.data.pending === name, 'removed');
            changed();
        },
        async reset() {
            archiveRound();
            saver.save(state.game);
            state.game = new Game();
            audio = null;
            syncCountdown();
            saver.switchGame(state.game);
            endSession(() => true, 'new-game');
            broadcast();
            await media.keepOnly([]);
        },
        audio({ roundId, playing, position }) {
            // Das Pause-Ereignis beim Wechsel der Frage gehört noch zur alten Datei.
            if (roundId !== state.game.round.id || !state.game.round.audio) return;
            if (!Number.isFinite(position) || position < 0) return;
            audio = { playing: Boolean(playing), position, at: Date.now() };
            io.to(PLAYER_ROOM).emit('audio', audioNow());
        },
    };

    io.on('connection', (socket) => {
        /** Registriert ein Ereignis, das immer mit { ok, ... } oder { ok: false, error } antwortet. */
        const handle = (event, fn) => socket.on(event, async (payload, ack) => {
            const reply = typeof ack === 'function' ? ack : () => {};
            try {
                const data = payload && typeof payload === 'object' ? payload : {};
                reply({ ok: true, ...(await fn(data)) });
            } catch (e) {
                if (!(e instanceof GameError)) console.error(`Fehler bei ${event}:`, e);
                reply({ ok: false, error: e instanceof GameError ? e.message : 'Das hat nicht geklappt. Versuch es noch einmal.' });
            }
        });

        handle('player:join', ({ name: wanted, code }) => {
            const { game } = state;
            const { name, isNew } = game.announce(wanted);
            const p = game.players.get(name);
            const key = `${game.id}:${name}`;

            if (code !== undefined && code !== null && code !== '') {
                if (codeAttempts.blocked(key)) throw new GameError('Zu viele Versuche. Warte eine Minute.');
                if (game.verify(name, code)) {
                    socket.data.player = name;
                    socket.data.pending = null;
                    socket.join(PLAYER_ROOM);
                    changed();
                    return { name, gameId: game.id, joined: true };
                }
                codeAttempts.fail(key);
            }

            const repeated = socket.data.pending === name;
            if (socket.data.player) socket.leave(PLAYER_ROOM);
            socket.data.player = null;
            socket.data.pending = name;
            if (isNew) changed();
            if (!repeated && !p.isVerified) io.to(GM_ROOM).emit('gm:join-request', { name, code: p.code });
            return { name, gameId: game.id, joined: false, wrongCode: Boolean(code) };
        });

        handle('player:answer', ({ roundId, answer }) => {
            if (!socket.data.player) throw new GameError('Du bist nicht angemeldet.');
            if (roundId !== state.game.round.id) throw new GameError('Diese Frage ist schon vorbei.');
            state.game.submitAnswer(socket.data.player, answer);
            changed();
        });

        handle('gm:login', ({ password, token }) => {
            const key = socket.handshake.address;
            if (!auth.checkToken(token)) {
                if (!password) throw new GameError('Bitte melde dich an.');
                if (gmAttempts.blocked(key)) throw new GameError('Zu viele Versuche. Warte eine Minute.');
                if (!auth.checkPassword(password)) {
                    gmAttempts.fail(key);
                    throw new GameError('Das Passwort stimmt nicht.');
                }
            }
            socket.data.gm = true;
            socket.join(GM_ROOM);
            socket.emit('gm:state', state.game.gmView(connectedNames()));
            return { token: auth.token };
        });

        handle('gm:action', ({ type, ...data }) => {
            if (!socket.data.gm) throw new GameError('Du bist nicht als Gamemaster angemeldet.');
            if (!Object.hasOwn(gmActions, type)) throw new GameError('Unbekannte Aktion.');
            return gmActions[type](data);
        });

        socket.on('disconnect', () => { if (socket.data.player) broadcast(); });
    });

    syncCountdown();
    return { stop: () => clearTimeout(countdown) };
}

module.exports = { attachSockets };
