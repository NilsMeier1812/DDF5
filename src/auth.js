'use strict';

const crypto = require('crypto');

const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

/** Der Token hängt nur vom Passwort ab und übersteht so einen Server-Neustart. */
class GmAuth {
    constructor(password) {
        this.password = password;
        this.token = crypto.createHmac('sha256', password).update('ddf5-gm-session').digest('hex');
    }

    checkPassword(value) { return typeof value === 'string' && safeEqual(value.trim(), this.password); }

    checkToken(value) { return typeof value === 'string' && safeEqual(value, this.token); }
}

/** Begrenzt Fehlversuche je Schlüssel in einem Zeitfenster. */
class AttemptLimiter {
    constructor(max, windowMs) {
        this.max = max;
        this.windowMs = windowMs;
        this.entries = new Map();
    }

    blocked(key) {
        const entry = this.entries.get(key);
        if (entry && Date.now() > entry.until) this.entries.delete(key);
        return (this.entries.get(key)?.count || 0) >= this.max;
    }

    fail(key) {
        const now = Date.now();
        for (const [k, e] of this.entries) if (now > e.until) this.entries.delete(k);
        const entry = this.entries.get(key) || { count: 0, until: now + this.windowMs };
        entry.count++;
        this.entries.set(key, entry);
    }
}

module.exports = { GmAuth, AttemptLimiter };
