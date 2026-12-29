/** Baut DOM-Elemente. Texte werden nie als HTML interpretiert. */
export function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
        if (value === null || value === undefined || value === false) continue;
        if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
        else if (key === 'class') el.className = value;
        else if (key === 'value') el.value = value;
        else el.setAttribute(key, value === true ? '' : value);
    }
    el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
    return el;
}

export const $ = (id) => document.getElementById(id);
export const cls = (...names) => names.filter(Boolean).join(' ');
export const hasValue = (v) => v !== null && v !== undefined && v !== '';

export const TYPE_LABELS = {
    MC: 'Multiple Choice',
    SEQUENCE: 'Reihenfolge',
    ESTIMATE: 'Schätzen',
    MATCHING: 'Zuordnen',
    TEXT: 'Textantwort',
    LIST: 'Aufzählen',
    INFO: 'Info',
    VIDEO_STREAM: 'Video',
    PLAYER_VOTE: 'Abstimmung',
    OFFLINE_RESULTS: 'Externe Ergebnisse',
};

/** Speicher kann im privaten Modus gesperrt sein. */
export const store = {
    get(area, key) { try { return window[area].getItem(key); } catch { return null; } },
    set(area, key, value) { try { window[area].setItem(key, value); } catch { /* dann eben ohne */ } },
    remove(area, key) { try { window[area].removeItem(key); } catch { /* dann eben ohne */ } },
};

export function hearts(lives) {
    const total = Math.max(3, lives);
    return h('span', { class: 'hearts', role: 'img', 'aria-label': lives === 1 ? '1 Leben' : `${lives} Leben` },
        Array.from({ length: total }, (_, i) => h('i', { class: i < lives && 'on' })));
}

export const formatNumber = (n) => Number(n).toLocaleString('de-DE', { maximumFractionDigits: 10 });

export function formatAnswer(value, type) {
    if (!hasValue(value)) return 'Keine Antwort';
    if (Array.isArray(value)) return value.map((v, i) => `${i + 1}. ${v}`).join('\n');
    if (typeof value === 'object') return Object.entries(value).map(([l, r]) => `${l}: ${r}`).join('\n');
    if (type === 'ESTIMATE' && Number.isFinite(Number(value))) return formatNumber(value);
    return String(value);
}

/** Vergleicht eine Antwort mit der Lösung. Freitext bewertet der Gamemaster selbst. */
export function judge(type, answer, solution) {
    if (!hasValue(answer) || !hasValue(solution)) return null;
    if (type === 'MC') return answer === solution ? { good: true, text: 'Richtig' } : { good: false, text: 'Falsch' };
    if (type === 'ESTIMATE') {
        const diff = Math.abs(Number(answer) - Number(String(solution).replace(',', '.')));
        if (!Number.isFinite(diff)) return null;
        return diff === 0 ? { good: true, text: 'Genau richtig', diff } : { text: `${formatNumber(Number(diff.toPrecision(12)))} daneben`, diff };
    }
    if (type === 'SEQUENCE' && Array.isArray(answer) && Array.isArray(solution)) {
        return partial(solution.filter((v, i) => answer[i] === v).length, solution.length);
    }
    if (type === 'MATCHING' && typeof answer === 'object' && typeof solution === 'object') {
        const entries = Object.entries(solution);
        return partial(entries.filter(([l, r]) => Object.hasOwn(answer, l) && answer[l] === r).length, entries.length);
    }
    return null;
}

function partial(hits, total) {
    if (hits === total) return { good: true, text: 'Alles richtig' };
    return { good: hits === 0 ? false : undefined, text: `${hits} von ${total} richtig` };
}

/** Behält die Elemente, damit ein verlorenes Herz sichtbar ausblendet. */
export function updateHearts(slot, lives) {
    const current = slot.firstElementChild;
    if (!current || current.children.length !== Math.max(3, lives)) {
        slot.replaceChildren(hearts(lives));
        return;
    }
    current.setAttribute('aria-label', `${lives} Leben`);
    [...current.children].forEach((el, i) => el.classList.toggle('on', i < lives));
}

export function solutionBoard(solution, type) {
    if (!hasValue(solution)) return null;
    return h('div', { class: 'solution' }, h('p', {}, 'Richtige Antwort'), h('strong', {}, formatAnswer(solution, type)));
}

/**
 * entries: [{ name, answer }], extra(name) kann pro Karte ein zusätzliches Element liefern.
 * order: einzeln aufgedeckte Namen, die zuletzt aufgedeckte Antwort steht vorn.
 */
export function answerCards(entries, { type, solution = null, heading = 'h3', powerVoter = [], order = [], extra = () => null }) {
    const rated = entries.filter((e) => hasValue(e.answer)).map((e) => ({ ...e, verdict: judge(type, e.answer, solution) }));
    if (type === 'ESTIMATE' && hasValue(solution)) rated.sort((a, b) => (a.verdict?.diff ?? 0) - (b.verdict?.diff ?? 0));
    else rated.sort((a, b) => order.indexOf(b.name) - order.indexOf(a.name));
    if (!rated.length) return h('p', { class: 'muted' }, 'Es gibt keine Antworten.');
    return h('div', { class: 'answers' }, rated.map(({ name, answer, verdict }) => h('div', {
        class: cls('answer', verdict?.good === true && 'good', verdict?.good === false && 'bad', !verdict && order.includes(name) && 'shown'),
    },
    h(heading, {}, type === 'PLAYER_VOTE' ? `${name} stimmt für` : name),
    h('p', {}, formatAnswer(answer, type)),
    verdict && h('p', { class: 'verdict' }, verdict.text),
    powerVoter.includes(name) && h('p', { class: 'verdict' }, 'Stimme zählt doppelt'), extra(name))));
}

/** extra(name) kann pro Zeile ein zusätzliches Element liefern. */
export function tallyList(tally, extra = () => null) {
    if (!tally?.length) return h('p', { class: 'muted' }, 'Es wurde keine Stimme abgegeben.');
    const max = tally[0].votes;
    return h('ol', { class: 'tally' }, tally.map(({ name, votes }) => {
        const bar = h('span', { class: 'bar' });
        bar.style.width = `${(votes / max) * 100}%`;
        return h('li', { class: votes === max && 'top' }, bar, h('strong', {}, name),
            h('span', {}, votes === 1 ? '1 Stimme' : `${votes} Stimmen`), extra(name));
    }));
}

/** Zeigt die Rundenzeit. Der Server schickt die Dauer mit, damit falsch gehende Geräteuhren egal sind. */
export function timer(el) {
    let base = null;
    const draw = () => {
        if (!base) return;
        const seconds = Math.floor((base.elapsed + (base.running ? performance.now() - base.at : 0)) / 1000);
        el.textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    };
    setInterval(draw, 250);
    return ({ elapsed, answeringOpen }) => {
        base = hasValue(elapsed) ? { elapsed, running: answeringOpen, at: performance.now() } : null;
        el.hidden = !base;
        el.classList.toggle('stopped', !answeringOpen);
        draw();
    };
}

export function toast(message, { bad = false, ms = 5000 } = {}) {
    let box = document.querySelector('.toasts');
    if (!box) {
        box = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
        document.body.append(box);
    }
    const el = h('div', { class: cls('toast', bad && 'bad') }, message);
    box.append(el);
    setTimeout(() => el.remove(), ms);
}

export function confirmDialog({ title, text, action, danger = false }) {
    return new Promise((resolve) => {
        const dialog = h('dialog', { class: 'small', 'aria-label': title },
            h('form', { method: 'dialog' }, h('h2', {}, title), h('p', {}, text),
                h('div', { class: 'actions' },
                    h('button', { class: 'btn', value: 'no' }, 'Abbrechen'),
                    h('button', { class: cls('btn', danger ? 'danger' : 'primary'), value: 'yes' }, action))));
        dialog.addEventListener('close', () => { dialog.remove(); resolve(dialog.returnValue === 'yes'); });
        document.body.append(dialog);
        dialog.showModal();
    });
}

/** Socket mit Verbindungsanzeige; request() liefert immer { ok, ... } oder { ok: false, error }. */
export function connect() {
    const socket = window.io();
    const bar = h('div', { class: 'offline-bar', role: 'alert', hidden: true }, 'Verbindung unterbrochen. Es wird neu verbunden …');
    document.body.append(bar);
    let timer;
    socket.on('connect', () => { clearTimeout(timer); bar.hidden = true; });
    const lost = () => { clearTimeout(timer); timer = setTimeout(() => { bar.hidden = false; }, 1200); };
    socket.on('disconnect', lost);
    socket.on('connect_error', () => { if (bar.hidden) lost(); });

    const request = async (event, data = {}) => {
        if (!socket.connected) return { ok: false, error: 'Gerade besteht keine Verbindung.' };
        try {
            return await socket.timeout(8000).emitWithAck(event, data);
        } catch {
            return { ok: false, error: 'Der Server antwortet nicht. Versuch es noch einmal.' };
        }
    };
    return { socket, request };
}
