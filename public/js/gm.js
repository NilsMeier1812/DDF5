import {
    $, h, cls, hasValue, store, hearts, formatAnswer, solutionBoard, answerCards, tallyList, toast, confirmDialog, timer, connect, TYPE_LABELS,
} from './common.js';

const TOKEN_KEY = 'ddf5-gm-token';
const { socket, request } = connect();
const audio = $('audio');
const showTime = timer($('timer'));
let state = null;

const isPassive = (type) => ['WAITING', 'INFO', 'VIDEO_STREAM'].includes(type);

// --- Anmeldung ---------------------------------------------------------------

async function login(credentials) {
    const res = await request('gm:login', credentials);
    if (res.ok) store.set('sessionStorage', TOKEN_KEY, res.token);
    $('login').hidden = res.ok;
    $('game').hidden = !res.ok;
    return res;
}

socket.on('connect', async () => {
    const token = store.get('sessionStorage', TOKEN_KEY);
    if (!token || !(await login({ token })).ok) {
        $('login').hidden = false;
        $('game').hidden = true;
        $('password').focus();
    }
});

$('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const res = await login({ password: $('password').value });
    $('login-error').textContent = res.ok ? '' : res.error;
    if (res.ok) $('password').value = '';
    else $('password').select();
});

async function act(type, data = {}) {
    const res = await request('gm:action', { type, ...data });
    if (!res.ok) toast(res.error, { bad: true });
    return res;
}

// Auf breiten Bildschirmen steht die Liste mit den Codes ohnehin sichtbar an der Seite.
socket.on('gm:join-request', ({ name, code }) => {
    if (window.innerWidth < 900) toast(`${name} möchte mitspielen. Code: ${code}`, { ms: 6000 });
});
socket.on('gm:state', (next) => { state = next; render(); });

// --- Darstellung -------------------------------------------------------------

const button = (label, onclick, kind) => h('button', { type: 'button', class: cls('btn', kind), onclick }, label);

/** Ersetzt den Inhalt nur bei Änderungen, damit Fokus und Animationen erhalten bleiben. */
function update(el, data, build) {
    const key = JSON.stringify(data);
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.replaceChildren(...[build()].flat().filter(Boolean));
}

function render() {
    const { round, players } = state;
    const verified = players.filter((p) => p.isVerified);
    const pending = players.filter((p) => !p.isVerified);
    const waiting = round.type === 'WAITING';

    $('round-no').textContent = `Runde ${state.roundNumber}`;
    $('meta').textContent = waiting ? '' : [
        TYPE_LABELS[round.type],
        round.targetPlayers.length ? `Stechen zwischen ${round.targetPlayers.join(' und ')}` : '',
        round.powerVoter.length ? `doppelte Stimme: ${round.powerVoter.join(', ')}` : '',
    ].filter(Boolean).join(', ');
    $('question').textContent = round.question;
    $('live').hidden = waiting;
    $('create').hidden = !waiting;
    $('finish-round').disabled = isPassive(round.type) && !state.history.length;

    renderControls(round);
    renderMedia(round);
    renderDisplay(round);
    showTime(round);
    renderPlayers(verified, pending);
    renderOffline(round, verified);

    const eligible = players.filter((p) => p.canAnswer);
    const answered = eligible.filter((p) => p.hasAnswered).length;
    $('count').textContent = isPassive(round.type) || round.revealed || round.type === 'OFFLINE_RESULTS' ? '' : `${answered} von ${eligible.length} haben geantwortet`;

    renderResults(round, verified);
    renderHistory();
}

function renderControls(round) {
    const { type, answeringOpen, revealed } = round;
    const running = !isPassive(type) && !revealed;
    update($('controls'), [type, answeringOpen, revealed], () => [
        running && answeringOpen && button('Abgabe schließen', () => act('close'), 'primary'),
        running && !answeringOpen && type !== 'OFFLINE_RESULTS' && button('Abgabe wieder öffnen', () => act('reopen')),
        running && !answeringOpen && button('Auflösen', reveal, 'primary'),
        type !== 'WAITING' && button('+ Erstellen', openComposer, running ? '' : 'primary'),
    ]);
}

function renderDisplay(round) {
    const { image, imageRevealed, textRevealed, answeringOpen, isInputBlocked } = round;
    update($('display'), [image, imageRevealed, textRevealed, answeringOpen, isInputBlocked], () => [
        image && button(imageRevealed ? 'Bild verbergen' : 'Bild zeigen', () => act('display', { image: !imageRevealed }), !imageRevealed && 'primary'),
        (image || !textRevealed) && button(textRevealed ? 'Text verbergen' : 'Text zeigen', () => act('display', { text: !textRevealed })),
        answeringOpen && button(isInputBlocked ? 'Eingabe freigeben' : 'Eingabe sperren', () => act('display', { blocked: !isInputBlocked })),
    ]);
}

function renderPlayers(verified, pending) {
    $('pending-section').hidden = !pending.length;
    update($('pending'), pending.map((p) => [p.name, p.code]), () => pending.map((p) => h('li', { class: 'person pending' },
        h('div', {}, h('h3', {}, p.name), h('span', { class: 'code' }, p.code)), removeButton(p.name))));

    const focused = document.activeElement?.dataset?.focus;
    update($('players'), verified.map((p) => [p.name, p.code, p.lives, p.hasAnswered, p.connected]), () => (verified.length
        ? verified.map((p) => h('li', { class: cls('person', p.hasAnswered && 'answered', p.lives <= 0 && 'out', !p.connected && 'away') },
            h('h3', { title: p.name }, p.name), h('span', { class: 'code' }, p.code),
            h('div', { class: 'stepper' },
                lifeButton(p.name, -1, p.lives <= 0), hearts(p.lives), lifeButton(p.name, 1, p.lives >= 5)),
            removeButton(p.name),
            h('small', {}, p.lives <= 0 ? 'Ausgeschieden' : !p.connected ? 'Nicht verbunden' : p.hasAnswered ? 'Hat geantwortet' : '')))
        : h('li', { class: 'muted' }, 'Noch niemand dabei. Schick den Einladungslink herum.')));
    if (focused) [...document.querySelectorAll('[data-focus]')].find((el) => el.dataset.focus === focused)?.focus();
}

function lifeButton(name, amount, disabled) {
    return h('button', {
        type: 'button', disabled, 'data-focus': `${amount}-${name}`,
        'aria-label': amount > 0 ? `${name} ein Leben geben` : `${name} ein Leben abziehen`,
        onclick: () => act('lives', { name, amount }),
    }, amount > 0 ? '+' : '−');
}

function removeButton(name) {
    return h('button', {
        type: 'button', class: 'remove', title: 'Entfernen', 'data-focus': `remove-${name}`, 'aria-label': `${name} entfernen`,
        onclick: async () => {
            if (await confirmDialog({ title: `${name} entfernen?`, text: 'Leben und aktuelle Antwort gehen dabei verloren.', action: 'Entfernen', danger: true })) act('removePlayer', { name });
        },
    }, '×');
}

function renderResults(round, players) {
    const box = $('results');
    if (isPassive(round.type) || (round.type === 'OFFLINE_RESULTS' && !round.revealed)) {
        update(box, null, () => null);
        return;
    }
    update(box, [round.id, round.revealed, round.answeringOpen, round.revealedAnswers, round.tally, players.map((p) => [p.name, p.answer])], () => {
        const solution = round.revealed ? round.correctAnswer : null;
        const anyAnswer = players.some((p) => hasValue(p.answer));
        return [
            solutionBoard(solution, round.type),
            !round.revealed && hasValue(round.correctAnswer) && h('p', { class: 'muted' }, 'Die Lösung ist hinterlegt und erscheint beim Auflösen.'),
            round.tally && tallyList(round.tally, (name) => (
                round.revealed && button('Leben abziehen', () => act('lives', { name, amount: -1 })))),
            (anyAnswer || round.revealed) && answerCards(players, {
                type: round.type,
                solution,
                powerVoter: round.powerVoter,
                order: round.revealedAnswers,
                extra: (name) => !round.answeringOpen && !round.revealed && (round.revealedAnswers.includes(name)
                    ? h('p', { class: 'verdict' }, 'Für alle sichtbar')
                    : button('Aufdecken', () => act('revealSingle', { name }))),
            }),
        ];
    });
}

function renderHistory() {
    $('history').hidden = !state.history.length;
    update($('history-list'), state.history, () => state.history.map((q) => h('div', {},
        h('dt', {}, `${q.question} (${TYPE_LABELS[q.type]})`),
        h('dd', {}, hasValue(q.correctAnswer) ? `Lösung: ${formatAnswer(q.correctAnswer, q.type)}` : 'Ohne Lösung',
            h('details', {}, h('summary', {}, 'Antworten'), answerCards(Object.entries(q.answers).map(([name, answer]) => ({ name, answer })), { type: q.type, solution: q.correctAnswer }))))));
}

// --- Medien ------------------------------------------------------------------

function renderMedia(round) {
    $('image').hidden = !round.image;
    if (round.image) {
        if ($('image').getAttribute('src') !== round.image) $('image').src = round.image;
    } else $('image').removeAttribute('src');

    $('video').hidden = !round.video;
    if (round.video) $('video').href = `https://www.youtube.com/watch?v=${round.video}`;

    audio.hidden = !round.audio;
    if (audio.dataset.round === round.id) return;
    audio.dataset.round = round.id;
    if (round.audio) audio.src = round.audio;
    else if (audio.hasAttribute('src')) { audio.removeAttribute('src'); audio.load(); }
}

function sendAudio() {
    if (!audio.hasAttribute('src')) return;
    socket.emit('gm:action', { type: 'audio', roundId: audio.dataset.round, playing: !audio.paused && !audio.ended, position: audio.currentTime });
}
for (const event of ['play', 'pause', 'seeked']) audio.addEventListener(event, sendAudio);

// --- Externe Ergebnisse ------------------------------------------------------

function renderOffline(round, players) {
    const active = round.type === 'OFFLINE_RESULTS' && !round.revealed;
    $('offline').hidden = !active;
    if (!active) return;
    // Bereits Getipptes übernehmen, wenn jemand dazukommt.
    const typed = $('offline-inputs').dataset.round === round.id ? offlineResults() : {};
    $('offline-inputs').dataset.round = round.id;
    update($('offline-inputs'), [round.id, players.map((p) => p.name)], () => players.map((p) => h('label', { class: 'field' }, p.name,
        h('input', { 'data-player': p.name, maxlength: 500, autocomplete: 'off', value: (Object.hasOwn(typed, p.name) ? typed[p.name] : p.answer) ?? '' }))));
}

function offlineResults() {
    return Object.fromEntries([...$('offline-inputs').querySelectorAll('input')].map((i) => [i.dataset.player, i.value]));
}

$('offline').addEventListener('submit', async (event) => {
    event.preventDefault();
    if ((await act('results', { results: offlineResults() })).ok) toast('Zwischenstand gespeichert.');
});

// --- Aktionen ----------------------------------------------------------------

function reveal() {
    act('reveal', state.round.type === 'OFFLINE_RESULTS' ? { results: offlineResults() } : {});
}

$('finish-round').addEventListener('click', async () => {
    if (await confirmDialog({
        title: `Runde ${state.roundNumber} beenden?`,
        text: 'Alle Fragen dieser Runde kommen ins Archiv. Bei der nächsten Abstimmung sind sie nicht mehr zu sehen.',
        action: 'Runde beenden',
    })) act('finishRound');
});

$('reset').addEventListener('click', async () => {
    if (await confirmDialog({
        title: 'Neues Spiel beginnen?',
        text: 'Das laufende Spiel wird gespeichert und beendet. Alle Kandidaten müssen sich mit einem neuen Code anmelden.',
        action: 'Neues Spiel beginnen',
        danger: true,
    })) act('reset');
});

$('copy-link').addEventListener('click', async () => {
    const link = `${window.location.origin}/`;
    try {
        await navigator.clipboard.writeText(link);
        toast('Einladungslink kopiert.');
    } catch {
        toast(`Einladungslink: ${link}`, { ms: 12000 });
    }
});

$('add-player').addEventListener('click', () => {
    $('add-form').reset();
    $('add-error').textContent = '';
    $('add-dialog').showModal();
});
$('add-cancel').addEventListener('click', () => $('add-dialog').close());
$('add-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const res = await request('gm:action', { type: 'createPlayer', name: $('add-name').value });
    if (!res.ok) { $('add-error').textContent = res.error; return; }
    $('add-dialog').close();
    toast(`${res.name} ist angelegt. Code: ${res.code}`, { ms: 12000 });
});

// --- Frage zusammenstellen ---------------------------------------------------

const removeRow = (row, list, min) => h('button', {
    type: 'button', class: 'btn icon', 'aria-label': 'Eintrag entfernen',
    onclick: () => (list.children.length > min ? row().remove() : toast(`Mindestens ${min} Einträge sind nötig.`, { bad: true })),
}, '×');

function rowList(legend, count, buildRow, addLabel) {
    const list = h('div', { class: 'option-list' });
    const add = () => { const row = buildRow(list); list.append(row); return row; };
    for (let i = 0; i < count; i++) add();
    return h('fieldset', {}, h('legend', {}, legend), list,
        h('div', {}, button(addLabel, () => {
            if (list.children.length >= 12) toast('Mehr als 12 Einträge gehen nicht.', { bad: true });
            else add().querySelector('input').focus();
        })));
}

const textInput = (label, props = {}) => h('input', { 'aria-label': label, placeholder: label, maxlength: 200, autocomplete: 'off', ...props });
const labelled = (label, props) => h('label', { class: 'field' }, label, h('input', { autocomplete: 'off', ...props }));

const fields = {
    MC: () => rowList('Antworten', 4, (list) => {
        const row = h('div', { class: 'option-row' }, textInput('Antwort', { 'data-option': true }),
            h('label', { class: 'correct' }, h('input', { type: 'radio', name: 'correct' }), 'Richtig'), removeRow(() => row, list, 2));
        return row;
    }, 'Antwort hinzufügen'),
    SEQUENCE: () => rowList('Einträge in der richtigen Reihenfolge', 3, (list) => {
        const row = h('div', { class: 'option-row plain' }, textInput('Eintrag', { 'data-option': true }), removeRow(() => row, list, 2));
        return row;
    }, 'Eintrag hinzufügen'),
    MATCHING: () => rowList('Zusammengehörige Paare', 3, (list) => {
        const row = h('div', { class: 'option-row pair' }, textInput('Begriff', { 'data-left': true }), textInput('Gehört zu', { 'data-right': true }), removeRow(() => row, list, 2));
        return row;
    }, 'Paar hinzufügen'),
    ESTIMATE: () => h('div', { class: 'offline-grid' },
        labelled('Minimum', { id: 'q-min', inputmode: 'decimal' }), labelled('Maximum', { id: 'q-max', inputmode: 'decimal' }),
        labelled('Lösung (optional)', { id: 'q-solution', inputmode: 'decimal' })),
    TEXT: () => labelled('Musterlösung (optional)', { id: 'q-solution', maxlength: 500 }),
    LIST: () => h('div', { class: 'stack' },
        labelled('Wie viele Antworten?', { id: 'q-count', type: 'number', min: 1, max: 20, value: 5 }),
        h('label', { class: 'field' }, 'Musterlösung (optional)', h('textarea', { id: 'q-solution', maxlength: 1000, rows: 2 }))),
    INFO: () => h('p', { class: 'muted' }, 'Die Kandidaten sehen nur den Text und deine Medien.'),
    VIDEO_STREAM: () => labelled('YouTube-Link', { id: 'q-video', inputmode: 'url', placeholder: 'https://www.youtube.com/watch?v=…' }),
    PLAYER_VOTE: () => null,
    OFFLINE_RESULTS: () => h('p', { class: 'muted' }, 'Die Kandidaten warten, während du die Ergebnisse einträgst. Beim Auflösen sehen sie alle.'),
};

const requiresText = ['TEXT', 'INFO'];

const groups = {
    question: { title: 'Frage stellen', text: 'Antworten sammeln und auflösen', types: ['TEXT', 'SEQUENCE', 'LIST', 'ESTIMATE', 'MATCHING', 'MC'] },
    vote: { title: 'Voting', text: 'Wer verliert ein Leben?', types: ['PLAYER_VOTE'] },
    other: { title: 'Sonstiges', text: 'Infos, Videos und Ergebnisse', types: ['INFO', 'VIDEO_STREAM', 'OFFLINE_RESULTS'] },
};
const formats = {
    TEXT: ['Textantwort', 'Freie Antwort eintippen'],
    SEQUENCE: ['Reihenfolge', 'Einträge richtig sortieren'],
    LIST: ['Aufzählen', 'Mehrere Antworten nennen'],
    ESTIMATE: ['Schätzen', 'Eine Zahl möglichst genau treffen'],
    MATCHING: ['Zuordnen', 'Zusammengehörige Paare finden'],
    MC: ['Multiple Choice', 'Eine Antwort auswählen'],
    PLAYER_VOTE: ['Voting', ''],
    INFO: ['Infos und Regeln', 'Text oder Bild für alle zeigen'],
    VIDEO_STREAM: ['YouTube-Video', 'Video bei allen abspielen'],
    OFFLINE_RESULTS: ['Ergebnisse eintragen', 'Punkte aus einem Spiel außerhalb der Seite'],
};
const targetHints = {
    ESTIMATE: 'Wähle zwei Kandidaten, die gegeneinander schätzen. Ohne Auswahl schätzen alle.',
    PLAYER_VOTE: 'Wähle die beiden Kandidaten, zwischen denen alle entscheiden. Ohne Auswahl sind alle wählbar.',
};
let composeType = null;

const tile = (title, text, onclick) => h('button', { type: 'button', class: 'tile', onclick }, h('strong', {}, title), h('span', {}, text));

function showPicker(title, tiles, onBack) {
    $('picker').hidden = false;
    $('composer-form').hidden = true;
    $('picker-title').textContent = title;
    $('picker-tiles').replaceChildren(...tiles);
    $('picker-back').hidden = !onBack;
    $('picker-back').onclick = onBack;
    tiles[0].focus();
}

function pickGroup() {
    showPicker('Was möchtest du erstellen?', Object.values(groups).map((g) => tile(g.title, g.text, () => pickFormat(g))));
}

function pickFormat(group) {
    // Bei nur einem Format gibt es nichts auszuwählen.
    if (group.types.length === 1) compose(group.types[0], pickGroup);
    else showPicker(group.title, group.types.map((t) => tile(...formats[t], () => compose(t, () => pickFormat(group)))), pickGroup);
}

function compose(type, onBack) {
    // Wer zurückgeht und dasselbe Format wählt, behält seine Eingaben.
    if (type !== composeType || !$('q-fields').hasChildNodes()) $('q-fields').replaceChildren(...[fields[type]()].filter(Boolean));
    composeType = type;
    $('picker').hidden = true;
    $('composer-form').hidden = false;
    $('composer-title').textContent = formats[type][0];
    $('composer-back').onclick = onBack;
    $('composer-error').textContent = '';
    $('q-text').placeholder = requiresText.includes(type) ? '' : 'Leer lassen für einen Standardtext';
    const anyone = $('target-list').children.length > 0;
    $('power-voters').hidden = type !== 'PLAYER_VOTE' || !anyone;
    $('q-targets').hidden = !targetHints[type] || !anyone;
    $('target-hint').textContent = targetHints[type] || '';
    $('q-text').focus();
}

function openComposer() {
    const alive = state.players.filter((p) => p.isVerified && p.lives > 0);
    for (const id of ['target-list', 'power-list']) {
        const checked = new Set(selected(id));
        $(id).replaceChildren(...alive.map((p) => {
            const box = h('input', { type: 'checkbox', value: p.name });
            box.checked = checked.has(p.name);
            return h('label', {}, box, p.name);
        }));
    }
    $('composer').showModal();
    pickGroup();
}

const selected = (id) => [...$(id).querySelectorAll('input:checked')].map((i) => i.value);
const value = (id) => $(id)?.value.trim() ?? '';

async function mediaRef(kind) {
    const file = $(`q-${kind}-file`).files[0];
    if (!file) return value(`q-${kind}-url`) || null;
    const res = await fetch(`/api/media/${kind}`, {
        method: 'POST',
        headers: { 'content-type': file.type || 'application/octet-stream', 'x-gm-token': store.get('sessionStorage', TOKEN_KEY) || '' },
        body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Das Hochladen hat nicht geklappt.');
    return data.url;
}

function readQuestion() {
    const type = composeType;
    const question = { type, question: value('q-text') };
    if (targetHints[type]) question.targetPlayers = selected('target-list');
    const texts = (selector) => [...$('q-fields').querySelectorAll(selector)].map((i) => i.value.trim());
    if (type === 'MC' || type === 'SEQUENCE') question.options = texts('[data-option]').filter(Boolean);
    if (type === 'MC') question.correctAnswer = $('q-fields').querySelector('[name=correct]:checked')?.closest('.option-row').querySelector('[data-option]').value.trim() || null;
    if (type === 'MATCHING') {
        const rights = texts('[data-right]');
        question.pairs = texts('[data-left]').map((left, i) => ({ left, right: rights[i] }));
    }
    if (type === 'ESTIMATE') Object.assign(question, { min: value('q-min'), max: value('q-max') });
    if (type === 'LIST') question.answerCount = value('q-count');
    if (type === 'VIDEO_STREAM') question.video = value('q-video');
    if (['ESTIMATE', 'TEXT', 'LIST'].includes(type)) question.correctAnswer = value('q-solution');
    if (type === 'PLAYER_VOTE') question.powerVoter = selected('power-list');
    return question;
}

$('create').addEventListener('click', openComposer);
$('picker-cancel').addEventListener('click', () => $('composer').close());
// Enter in einem Eingabefeld soll keine halbfertige Frage starten.
$('composer-form').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault(); });
$('composer-cancel').addEventListener('click', () => $('composer').close());
$('composer-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const start = $('composer-start');
    if (start.disabled) return;
    start.disabled = true;
    $('composer-error').textContent = '';
    try {
        const question = readQuestion();
        [question.image, question.audio] = [await mediaRef('image'), await mediaRef('audio')];
        const res = await request('gm:action', { type: 'start', question });
        if (!res.ok) throw new Error(res.error);
        $('composer').close();
        $('composer-form').reset();
        for (const id of ['q-media', 'q-targets']) $(id).open = false;
        $('q-fields').replaceChildren();
    } catch (e) {
        $('composer-error').textContent = e.message;
        $('composer-error').scrollIntoView({ block: 'nearest' });
    } finally {
        start.disabled = false;
    }
});

// Kostenlose Hoster legen den Server ohne Anfragen schlafen, auch während eines Spiels.
setInterval(() => fetch('/healthz').catch(() => {}), 240000);
