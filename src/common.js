'use strict';

/** Der Text eines GameError darf direkt angezeigt werden. */
class GameError extends Error {}

function cleanText(value, max) {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    return String(value).trim().slice(0, max);
}

function cleanNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string' || !value.trim()) return null;
    const n = Number(value.trim().replace(',', '.'));
    return Number.isFinite(n) ? n : null;
}

module.exports = { GameError, cleanText, cleanNumber };
