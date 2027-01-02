'use strict';

const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const { Game, GameError } = require('./game');
const { Saver } = require('./storage');
const { MediaStore, MAX_BYTES } = require('./media');
const { GmAuth } = require('./auth');
const { attachSockets } = require('./sockets');

const PUBLIC = path.join(__dirname, '..', 'public');
const ARCHIVE_CACHE_MS = 5 * 60_000;

const CSP = [
    "default-src 'self'",
    // Steuerung der eingebetteten YouTube-Videos
    "script-src 'self' https://www.youtube.com",
    "img-src 'self' data: https: http:",
    "media-src 'self' https: http:",
    "connect-src 'self' ws: wss:",
    'frame-src https://www.youtube-nocookie.com',
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
].join('; ');

async function loadActiveGame(storage, media) {
    // Fehler werden bewusst weitergereicht: sonst würde ein kurzer Datenbank-Ausfall
    // beim Start das laufende Spiel durch ein leeres ersetzen.
    const id = await storage.getActiveGameId();
    const data = id && await storage.loadGame(id);
    if (!data) return { game: id ? new Game(id) : new Game(), isNew: true };
    const game = Game.fromData(id, data);
    for (const key of ['image', 'audio']) {
        const ref = game.round[key];
        if (ref?.startsWith('/media/') && !media.has(ref)) game.round[key] = null;
    }
    return { game, isNew: false };
}

/** Zeigt nur das eine freigegebene Spiel und nichts Vertrauliches wie Codes. */
function archiveLoader(storage, gameId) {
    let cached = null;
    return async () => {
        if (cached && Date.now() < cached.until) return cached.value;
        const archive = await storage.loadArchive(gameId);
        const value = archive && {
            gameId,
            date: archive.data.lastUpdated ?? null,
            playerCount: Object.keys(archive.data.players || {}).length,
            rounds: archive.rounds.map(({ roundId, playerLives, questions }) => ({
                roundId, playerLives: playerLives || {}, questions: questions || [],
            })),
        };
        cached = { value, until: Date.now() + ARCHIVE_CACHE_MS };
        return value;
    };
}

async function createApp({ storage, gmPassword, archiveGameId, saverOptions }) {
    const media = new MediaStore();
    const auth = new GmAuth(gmPassword);
    const saver = new Saver(storage, saverOptions);
    const { game, isNew } = await loadActiveGame(storage, media);
    const state = { game };
    if (isNew) saver.switchGame(game);

    const app = express();
    app.disable('x-powered-by');
    app.use((req, res, next) => {
        res.set({
            'Content-Security-Policy': CSP,
            'X-Content-Type-Options': 'nosniff',
            // YouTube spielt eingebettete Videos nur mit Referrer ab.
            'Referrer-Policy': 'strict-origin-when-cross-origin',
        });
        next();
    });

    const page = (file) => (req, res) => res.sendFile(path.join(PUBLIC, file));
    app.get('/', page('index.html'));
    app.get('/gm', page('gamemaster.html'));
    app.get('/p/:name', page('player.html'));
    app.get('/stats', page('analysis.html'));
    app.get('/healthz', (req, res) => res.json({ ok: true }));

    const loadArchive = archiveLoader(storage, archiveGameId);
    app.get('/api/archive', async (req, res, next) => {
        try {
            const archive = await loadArchive();
            if (!archive) return res.status(404).json({ error: 'Das gespeicherte Spiel wurde nicht gefunden.' });
            return res.json(archive);
        } catch (e) { return next(e); }
    });

    const requireGm = (req, res, next) => (auth.checkToken(req.get('x-gm-token'))
        ? next() : res.status(401).json({ error: 'Bitte melde dich neu an.' }));
    app.post('/api/media/:kind', requireGm, express.raw({ type: () => true, limit: MAX_BYTES }), async (req, res, next) => {
        try {
            const type = (req.get('content-type') || '').split(';')[0].trim();
            res.json({ url: await media.add(req.params.kind, type, req.body) });
        } catch (e) { next(e); }
    });
    app.get('/media/:id', (req, res) => {
        const file = media.file(req.params.id);
        if (!file) return res.sendStatus(404);
        return res.type(file.type).sendFile(file.path, { dotfiles: 'allow', maxAge: '1h' });
    });

    app.use(express.static(PUBLIC, { index: false }));
    app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC, '404.html')));
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
        if (err instanceof GameError) return res.status(400).json({ error: err.message });
        if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Die Datei ist zu groß.' });
        if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Ungültige Anfrage.' });
        console.error('Serverfehler:', err);
        return res.status(500).json({ error: 'Serverfehler. Versuch es gleich noch einmal.' });
    });

    const server = http.createServer(app);
    const io = new Server(server, { maxHttpBufferSize: 1e5 });
    const sockets = attachSockets(io, { state, saver, media, auth });

    async function close() {
        sockets.stop();
        // Eine hängende Verbindung darf das Speichern nicht aufhalten.
        const closed = new Promise((resolve) => { io.close(resolve); });
        server.closeAllConnections();
        await Promise.race([closed, new Promise((resolve) => { setTimeout(resolve, 1000); })]);
        await saver.flush();
        await media.destroy();
    }

    return { server, state, close };
}

module.exports = { createApp };
