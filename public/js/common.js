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
    ASSOCIATION: 'Minispiel',
    WHO_WOULD: 'Minispiel',
    TOP_ANSWERS: 'Minispiel',
    SORTING: 'Minispiel',
    FINALE: 'Finale',
};

export const button = (label, onclick, kind) => h('button', { type: 'button', class: cls('btn', kind), onclick }, label);

/** Ersetzt den Inhalt nur bei Änderungen, damit Fokus und Animationen erhalten bleiben. */
export function update(el, data, build) {
    const key = JSON.stringify(data);
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    const focused = el.contains(document.activeElement) && document.activeElement.dataset.focus;
    el.replaceChildren(...[build()].flat(3).filter(Boolean));
    if (focused) [...el.querySelectorAll('[data-focus]')].find((e) => e.dataset.focus === focused)?.focus();
}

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
    if (Array.isArray(value)) return type === 'SEQUENCE' ? value.map((v, i) => `${i + 1}. ${v}`).join('\n') : value.join(', ');
    if (typeof value === 'object') return Object.entries(value).map(([l, r]) => `${l}: ${r}`).join('\n');
    if (type === 'OFFLINE_RESULTS' && typeof value === 'number') return `${value}. Platz`;
    if (type === 'ESTIMATE' && Number.isFinite(Number(value))) return formatNumber(value);
    return String(value);
}

/**
 * Bewertet eine Antwort: { good, text, diff } oder null, wenn es nichts zu bewerten gibt.
 * mark kommt vom Gamemaster, beim Aufzählen als Liste der richtigen Einträge.
 */
function judge({ type, answer, solution, mark, marked, total }) {
    if (type === 'LIST') return marked ? partial(mark?.length || 0, total || answer.length) : null;
    const auto = compare(type, answer, solution);
    if (!mark) return auto;
    return type === 'ESTIMATE' && auto ? { ...auto, good: true } : { good: true, text: 'Richtig' };
}

function compare(type, answer, solution) {
    if (!hasValue(solution)) return null;
    if (type === 'MC') {
        const [chosen, correct] = [[answer].flat(), [solution].flat()]; // ältere Spiele kennen nur eine Antwort
        const hits = chosen.filter((o) => correct.includes(o)).length;
        const misses = chosen.length - hits;
        if (!hits) return { good: false, text: 'Falsch' };
        if (hits === correct.length && !misses) return { good: true, text: 'Richtig' };
        return { text: `${hits} von ${correct.length} richtig${misses ? `, ${misses} falsch` : ''}` };
    }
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
    if (hits >= total) return { good: true, text: 'Alles richtig' };
    return { good: hits === 0 ? false : undefined, text: `${hits} von ${total} richtig` };
}

/** Zerlegt mehrteilige Antworten in Zeilen mit eigener Bewertung (true, false oder unbewertet). */
function answerParts({ type, answer, solution, mark }) {
    const rate = (check) => (hasValue(solution) && mark !== true ? check() : undefined);
    if (type === 'LIST' && Array.isArray(answer)) return answer.map((text, i) => ({ text, good: mark?.includes(i) || undefined }));
    if (type === 'MC') return [answer].flat().map((text) => ({ text, good: rate(() => [solution].flat().includes(text)) }));
    if (type === 'SEQUENCE' && Array.isArray(answer)) {
        return answer.map((text, i) => ({ text: `${i + 1}. ${text}`, good: rate(() => solution[i] === text) }));
    }
    if (type === 'MATCHING' && typeof answer === 'object') {
        return Object.entries(answer).map(([l, r]) => ({ text: `${l}: ${r}`, good: rate(() => solution[l] === r) }));
    }
    return null;
}

const sign = (good) => (good === undefined ? null
    : h('span', { class: cls('sign', good ? 'yes' : 'no'), role: 'img', 'aria-label': good ? 'richtig' : 'falsch' }, good ? '✓' : '✗'));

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
    const several = ['LIST', 'MC'].includes(type) && Array.isArray(solution) && solution.length > 1;
    return h('div', { class: 'solution' }, h('p', {}, several ? 'Richtige Antworten' : 'Richtige Antwort'),
        several ? h('ul', {}, solution.map((s) => h('li', {}, s))) : h('strong', {}, formatAnswer(solution, type)));
}

/** Platzierungen aus einem Spiel außerhalb der Seite, der Beste steht oben. */
function ranking(entries) {
    const sorted = [...entries].sort((a, b) => a.answer - b.answer || a.name.localeCompare(b.name, 'de'));
    return h('ul', { class: 'ranking' }, sorted.map(({ name, answer }) => h('li', { class: answer === 1 && 'first' },
        h('span', { class: 'place', 'aria-label': `Platz ${answer}` }, `${answer}.`), h('strong', {}, name))));
}

/**
 * entries: [{ name, answer }], extra(name) kann pro Karte ein zusätzliches Element liefern.
 * order: einzeln aufgedeckte Namen, die zuletzt aufgedeckte Antwort steht vorn.
 * marks und total: Häkchen des Gamemasters und verlangte Anzahl beim Aufzählen.
 * onMark(name, { item, correct }): macht die Häkchen anklickbar.
 */
export function answerCards(entries, {
    type, solution = null, marks = {}, total = null, heading = 'h3', powerVoter = [], order = [], extra = () => null, onMark = null,
}) {
    const given = entries.filter((e) => hasValue(e.answer));
    if (!given.length) return h('p', { class: 'muted' }, 'Es gibt keine Antworten.');
    if (type === 'OFFLINE_RESULTS' && given.every((e) => typeof e.answer === 'number')) return ranking(given);

    const marked = Object.keys(marks).length > 0;
    const rated = given.map(({ name, answer }) => {
        const mark = Object.hasOwn(marks, name) ? marks[name] : null;
        return {
            name, answer, mark, verdict: judge({ type, answer, solution, mark, marked, total }), parts: answerParts({ type, answer, solution, mark }),
        };
    });
    if (type === 'ESTIMATE' && hasValue(solution)) rated.sort((a, b) => (a.verdict?.diff ?? 0) - (b.verdict?.diff ?? 0));
    else rated.sort((a, b) => order.indexOf(b.name) - order.indexOf(a.name));

    const markButton = (name, on, label, item) => h('button', {
        type: 'button', class: 'mark', 'aria-pressed': String(on), 'data-focus': `mark-${name}-${item ?? ''}`,
        onclick: () => onMark(name, { item, correct: !on }),
    }, h('span', { class: 'tick', 'aria-hidden': 'true' }, on ? '✓' : ''), label);

    const body = ({ name, answer, parts }) => {
        if (!parts) return h('p', {}, formatAnswer(answer, type));
        return h('ul', { class: 'parts' }, parts.map(({ text, good }, i) => h('li', {},
            onMark && type === 'LIST' ? markButton(name, Boolean(good), text, i)
                : [sign(good) || (parts.some((p) => p.good !== undefined) && h('span', { class: 'sign' })), h('span', {}, text)])));
    };

    return h('div', { class: 'answers' }, rated.map((entry) => {
        const { name, mark, verdict } = entry;
        return h('div', {
            class: cls('answer', verdict?.good === true && 'good', verdict?.good === false && 'bad', !verdict && order.includes(name) && 'shown'),
        },
        h(heading, {}, type === 'PLAYER_VOTE' ? `${name} stimmt für` : name, verdict?.good === true && sign(true)),
        body(entry),
        verdict && h('p', { class: 'verdict' }, verdict.text),
        powerVoter.includes(name) && h('p', { class: 'verdict' }, 'Stimme zählt doppelt'),
        // Was die Lösung schon als richtig erkennt, braucht kein Häkchen.
        onMark && type !== 'LIST' && (mark || verdict?.good !== true) && markButton(name, Boolean(mark), 'Als richtig markieren'),
        extra(name));
    }));
}

/** Endstand eines Minispiels: [{ place, name, members, value }], place darf fehlen. */
export function resultList(rows) {
    return h('ul', { class: 'ranking' }, rows.map(({ place, name, members, value }) => h('li', { class: place === 1 && 'first' },
        place && h('span', { class: 'place', 'aria-label': `Platz ${place}` }, `${place}.`),
        h('div', {}, h('strong', {}, name), members.length > 0 && h('small', {}, members.join(', '))),
        value && h('span', { class: 'value' }, value))));
}

/** Lösung und Antworten einer Frage aus dem Verlauf oder Archiv. */
export function pastQuestion(q, heading) {
    if (q.result) return h('div', { class: 'past-question' }, resultList(q.result));
    const entries = Object.entries(q.answers || {}).map(([name, answer]) => ({ name, answer }));
    return h('div', { class: 'past-question' }, solutionBoard(q.correctAnswer, q.type),
        answerCards(entries, { type: q.type, solution: q.correctAnswer, marks: q.marks, total: q.answerCount, heading }));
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

/** Zeigt die restliche Zeit eines Countdowns, die letzten zehn Sekunden in Rot. */
export function countdown(el) {
    let end = null;
    const draw = () => {
        if (end === null) return;
        const seconds = Math.ceil(Math.max(0, end - performance.now()) / 1000);
        const text = seconds === 1 ? 'Noch 1 Sekunde' : `Noch ${seconds} Sekunden`;
        if (el.textContent !== text) el.textContent = text;
        el.classList.toggle('urgent', seconds <= 10);
    };
    setInterval(draw, 200);
    return ({ remaining }) => {
        end = hasValue(remaining) ? performance.now() + remaining : null;
        el.hidden = end === null;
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
