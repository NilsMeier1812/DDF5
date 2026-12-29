'use strict';

const crypto = require('crypto');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { GameError, LIMITS } = require('./game');

const KINDS = {
    image: { label: 'Das Bild', maxBytes: 5e6, type: /^image\/(png|jpe?g|gif|webp|avif)$/ },
    audio: { label: 'Die Audiodatei', maxBytes: 15e6, type: /^audio\/[\w.+-]+$/ },
};
const MAX_BYTES = Math.max(...Object.values(KINDS).map((k) => k.maxBytes));

/** Hochgeladene Dateien liegen im Temp-Ordner, solange ihre Frage läuft. */
class MediaStore {
    constructor() {
        this.files = new Map();
        this.dir = null;
    }

    async add(kind, type, buffer) {
        const rule = Object.hasOwn(KINDS, kind) ? KINDS[kind] : null;
        if (!rule || !rule.type.test(type || '')) throw new GameError('Dieses Dateiformat wird nicht unterstützt.');
        if (!Buffer.isBuffer(buffer) || !buffer.length) throw new GameError('Die Datei ist leer.');
        if (buffer.length > rule.maxBytes) {
            throw new GameError(`${rule.label} darf höchstens ${rule.maxBytes / 1e6} MB groß sein.`);
        }
        this.dir ??= await fs.mkdtemp(path.join(os.tmpdir(), 'ddf5-media-'));
        const id = crypto.randomBytes(16).toString('hex');
        await fs.writeFile(path.join(this.dir, id), buffer);
        this.files.set(id, type);
        // Nicht verwendete Uploads (z. B. abgebrochene Fragen) nicht ansammeln.
        const extra = [...this.files.keys()].slice(0, -6);
        await this.delete(extra);
        return `/media/${id}`;
    }

    /** Prüft einen Verweis aus dem Frageformular: eigener Upload oder http(s)-Link. */
    resolve(ref) {
        if (ref === null || ref === undefined || ref === '') return null;
        if (typeof ref !== 'string' || ref.length > LIMITS.url) throw new GameError('Der Medien-Link ist ungültig.');
        if (this.has(ref)) return ref;
        if (ref.startsWith('/media/')) throw new GameError('Die Datei ist nicht mehr da. Bitte lade sie noch einmal hoch.');
        let url = null;
        try { url = new URL(ref); } catch { /* unten behandelt */ }
        if (!url || !/^https?:$/.test(url.protocol)) throw new GameError('Medien-Links müssen mit http:// oder https:// beginnen.');
        return url.href;
    }

    has(ref) { return typeof ref === 'string' && ref.startsWith('/media/') && this.files.has(ref.slice(7)); }

    file(id) {
        return this.files.has(id) ? { path: path.join(this.dir, id), type: this.files.get(id) } : null;
    }

    async keepOnly(refs) {
        const keep = new Set(refs.filter(Boolean).map((r) => r.replace('/media/', '')));
        await this.delete([...this.files.keys()].filter((id) => !keep.has(id)));
    }

    async delete(ids) {
        for (const id of ids) {
            this.files.delete(id);
            await fs.rm(path.join(this.dir, id), { force: true });
        }
    }

    async destroy() {
        if (this.dir) await fs.rm(this.dir, { recursive: true, force: true });
    }
}

module.exports = { MediaStore, MAX_BYTES };
