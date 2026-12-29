'use strict';

const crypto = require('crypto');
const { createApp } = require('./src/app');
const { createStorage } = require('./src/storage');

const PORT = process.env.PORT || 3000;
const ARCHIVE_GAME_ID = process.env.ARCHIVE_GAME_ID || 'game_1771440909023';

function gmPassword() {
    const configured = process.env.GM_PASSWORD?.trim();
    if (configured) return configured;
    const generated = crypto.randomBytes(5).toString('hex');
    console.warn(`GM_PASSWORD ist nicht gesetzt. Passwort bis zum nächsten Neustart: ${generated}`);
    return generated;
}

async function main() {
    const app = await createApp({
        storage: createStorage(__dirname),
        gmPassword: gmPassword(),
        archiveGameId: ARCHIVE_GAME_ID,
    });
    app.server.listen(PORT, () => console.log(`Server läuft auf Port ${PORT}, Spiel ${app.state.game.id}`));

    let stopping = false;
    const stop = async () => {
        if (stopping) return;
        stopping = true;
        setTimeout(() => process.exit(1), 8000).unref();
        await app.close();
        process.exit(0);
    };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
}

main().catch((e) => {
    console.error('Start fehlgeschlagen:', e.message);
    process.exit(1);
});
