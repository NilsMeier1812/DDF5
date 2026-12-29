'use strict';

const fs = require('fs/promises');
const path = require('path');

/** Firestore, mit denselben Pfaden wie in der alten Version. */
class FirestoreStorage {
    constructor(serviceAccount) {
        const { initializeApp, cert } = require('firebase-admin/app');
        const { getFirestore, FieldValue } = require('firebase-admin/firestore');
        this.FieldValue = FieldValue;
        this.db = getFirestore(initializeApp({ credential: cert(serviceAccount) }));
        this.db.settings({ ignoreUndefinedProperties: true });
        this.meta = this.db.collection('settings').doc('server_state');
    }

    game(id) { return this.db.collection('games').doc(id); }

    async getActiveGameId() { return (await this.meta.get()).data()?.activeGameId || null; }

    async setActiveGameId(id) { await this.meta.set({ activeGameId: id }); }

    async loadGame(id) { return (await this.game(id).get()).data() || null; }

    async saveGame(id, data) {
        await this.game(id).set({ ...data, lastUpdated: this.FieldValue.serverTimestamp() });
    }

    // Feste Dokument-ID, damit ein wiederholter Versuch keine doppelte Runde anlegt.
    async addRound(id, record) {
        await this.game(id).collection('archived_rounds').doc(`round_${record.roundId}`)
            .set({ ...record, timestamp: this.FieldValue.serverTimestamp() });
    }

    async loadArchive(id) {
        const data = await this.loadGame(id);
        if (!data) return null;
        const rounds = await this.game(id).collection('archived_rounds').orderBy('roundId', 'asc').get();
        return {
            data: { ...data, lastUpdated: data.lastUpdated?.toDate?.().toISOString() ?? null },
            rounds: rounds.docs.map((d) => d.data()),
        };
    }
}

/** JSON-Dateien für die lokale Entwicklung ohne Firebase. */
class FileStorage {
    constructor(dir) { this.dir = dir; }

    async read(file) {
        try {
            return JSON.parse(await fs.readFile(path.join(this.dir, file), 'utf8'));
        } catch (e) {
            if (e.code === 'ENOENT') return null;
            throw e;
        }
    }

    async write(file, data) {
        await fs.mkdir(this.dir, { recursive: true });
        const target = path.join(this.dir, file);
        await fs.writeFile(`${target}.tmp`, JSON.stringify(data, null, 2));
        await fs.rename(`${target}.tmp`, target);
    }

    async getActiveGameId() { return (await this.read('state.json'))?.activeGameId || null; }

    async setActiveGameId(id) { await this.write('state.json', { activeGameId: id }); }

    async loadGame(id) { return this.read(`${id}.json`); }

    async saveGame(id, data) {
        await this.write(`${id}.json`, { ...data, lastUpdated: new Date().toISOString() });
    }

    async addRound(id, record) {
        const rounds = ((await this.read(`${id}.rounds.json`)) || []).filter((r) => r.roundId !== record.roundId);
        await this.write(`${id}.rounds.json`, [...rounds, record]);
    }

    async loadArchive(id) {
        const data = await this.loadGame(id);
        return data && { data, rounds: (await this.read(`${id}.rounds.json`)) || [] };
    }
}

/**
 * Mit FIREBASE_CREDENTIALS (oder service-account-key.json) wird Firestore genutzt.
 * Kaputte Zugangsdaten brechen den Start ab, statt unbemerkt nur lokal zu speichern.
 */
function createStorage(root) {
    let serviceAccount = null;
    if (process.env.FIREBASE_CREDENTIALS) {
        try {
            serviceAccount = JSON.parse(process.env.FIREBASE_CREDENTIALS);
        } catch {
            throw new Error('FIREBASE_CREDENTIALS enthält kein gültiges JSON.');
        }
    } else {
        try {
            serviceAccount = require(path.join(root, 'service-account-key.json'));
        } catch (e) {
            if (e.code !== 'MODULE_NOT_FOUND') throw e;
        }
    }
    if (serviceAccount) {
        console.log('Speicher: Firebase');
        return new FirestoreStorage(serviceAccount);
    }
    console.warn('Speicher: lokale Dateien in data/ (keine Firebase-Zugangsdaten gefunden)');
    return new FileStorage(process.env.DATA_DIR || path.join(root, 'data'));
}

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Schreibt nacheinander, fasst schnelle Änderungen zusammen und wiederholt fehlgeschlagene Versuche. */
class Saver {
    constructor(storage, { delay = 300, retryDelay = 1000 } = {}) {
        this.storage = storage;
        this.delay = delay;
        this.retryDelay = retryDelay;
        this.queue = Promise.resolve();
        this.timer = null;
        this.pending = null;
    }

    enqueue(label, fn) {
        this.queue = this.queue.then(async () => {
            for (let attempt = 1; attempt <= 4; attempt++) {
                try {
                    return await fn();
                } catch (e) {
                    console.error(`${label} fehlgeschlagen (Versuch ${attempt}):`, e.message);
                    if (attempt < 4) await wait(this.retryDelay * attempt);
                }
            }
        });
        return this.queue;
    }

    save(game) {
        this.pending = game;
        this.timer ??= setTimeout(() => this.commit(), this.delay);
    }

    commit() {
        clearTimeout(this.timer);
        this.timer = null;
        if (!this.pending) return;
        const { id } = this.pending;
        const data = this.pending.toData();
        this.pending = null;
        this.enqueue('Speichern', () => this.storage.saveGame(id, data));
    }

    addRound(id, record) {
        const copy = structuredClone(record);
        this.enqueue('Archivieren', () => this.storage.addRound(id, copy));
    }

    switchGame(game) {
        this.commit();
        const data = game.toData();
        this.enqueue('Neues Spiel anlegen', () => this.storage.saveGame(game.id, data));
        this.enqueue('Aktives Spiel setzen', () => this.storage.setActiveGameId(game.id));
    }

    flush() {
        this.commit();
        return this.queue;
    }
}

module.exports = { createStorage, FileStorage, Saver };
