import {
    $, h, cls, button, update, hasValue, store, hearts, solutionBoard, answerCards, pastQuestion, tallyList, toast, confirmDialog, timer, countdown, connect, TYPE_LABELS,
} from './common.js';
import { leadVideo } from './youtube.js';
import { rowList, removeRow, textInput, labelled } from './fields.js';
import { miniForms } from './mini/forms.js';
import { renderMini } from './mini/gm.js';

const TOKEN_KEY = 'ddf5-gm-token';
const { socket, request } = connect();
const audio = $('audio');
const showTime = timer($('timer'));
const showCountdown = countdown($('countdown'));
let state = null;
let video = null; // { roundId, hidden, player }

const isPassive = (type) => ['WAITING', 'INFO', 'VIDEO_STREAM'].includes(type);

// --- Anmeldung ---------------------------------------------------------------

async function login(credentials) {
    const res = await request('gm:login', credentials);
    if (res.ok) store.set('sessionStorage', TOKEN_KEY, res.token);
    $('login').hidden = res.ok;
    $('game').hidden = !res.ok;
    video?.player.resend(); // nach einem Neustart kennt der Server die Position nicht mehr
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
    renderCountdown(round);
    renderPlayers(verified, pending, round);

    const eligible = players.filter((p) => p.canAnswer);
    const answered = eligible.filter((p) => p.hasAnswered).length;
    const noAnswers = round.mini ? round.mini.phase !== 'play' || !round.mini.steps?.length : isPassive(round.type);
    $('count').textContent = noAnswers || round.revealed || round.type === 'OFFLINE_RESULTS' ? '' : `${answered} von ${eligible.length} haben geantwortet`;

    renderMini($('mini-controls'), $('mini-board'), round, (data) => act('mini', data));
    renderResults(round, verified);
    renderHistory();
}

function renderControls(round) {
    const { type, answeringOpen, revealed, revealedAnswers } = round;
    const { mini } = round;
    const step = mini?.phase === 'play' && mini.steps?.at(-1);
    const running = mini ? Boolean(step && !step.shown) : !isPassive(type) && !revealed;
    // Beim Voting gibt es keine Lösung, dort deckt schon „Auflösen“ alles auf.
    const canShowAll = running && !mini && !answeringOpen && type !== 'PLAYER_VOTE'
        && state.players.some((p) => p.hasAnswered && !revealedAnswers.includes(p.name));
    update($('controls'), [type, answeringOpen, revealed, canShowAll, running], () => [
        running && answeringOpen && button('Abgabe schließen', () => act('close'), !mini && 'primary'),
        running && !answeringOpen && button('Abgabe wieder öffnen', () => act('reopen')),
        canShowAll && button('Alle Antworten aufdecken', () => act('revealAnswers')),
        running && !answeringOpen && !mini && button('Auflösen', () => act('reveal'), 'primary'),
        type === 'OFFLINE_RESULTS' && button('Platzierungen ändern', editPlacements),
        type !== 'WAITING' && button('+ Erstellen', openComposer, running ? '' : 'primary'),
    ]);
}

function renderCountdown(round) {
    const running = hasValue(round.remaining);
    $('countdown-form').hidden = !round.answeringOpen;
    $('countdown-stop').hidden = !running;
    $('countdown-length').hidden = running;
    $('countdown-start').hidden = running;
    showCountdown(round);
}

function renderDisplay(round) {
    const { image, imageRevealed, textRevealed, answeringOpen, isInputBlocked, type, hidden } = round;
    const passive = { VIDEO_STREAM: 'Video', INFO: 'Info' }[type];
    update($('display'), [image, imageRevealed, textRevealed, answeringOpen, isInputBlocked, type, hidden], () => [
        passive && button(hidden ? `${passive} wieder zeigen` : `${passive} verstecken`, () => act('display', { hidden: !hidden }), 'primary'),
        hidden && h('span', { class: 'muted' }, 'Die Kandidaten sehen gerade den Wartebildschirm.'),
        image && button(imageRevealed ? 'Bild verbergen' : 'Bild zeigen', () => act('display', { image: !imageRevealed }), !imageRevealed && 'primary'),
        (image || !textRevealed) && button(textRevealed ? 'Text verbergen' : 'Text zeigen', () => act('display', { text: !textRevealed })),
        answeringOpen && !round.mini && button(isInputBlocked ? 'Eingabe freigeben' : 'Eingabe sperren', () => act('display', { blocked: !isInputBlocked })),
    ]);
}

function renderPlayers(verified, pending, round) {
    const answered = (p) => p.hasAnswered && round.type !== 'OFFLINE_RESULTS';
    const asked = (p) => round.answeringOpen && p.canAnswer;
    $('pending-section').hidden = !pending.length;
    update($('pending'), pending.map((p) => [p.name, p.code]), () => pending.map((p) => h('li', { class: 'person pending' },
        h('div', {}, h('h3', {}, p.name), h('span', { class: 'code' }, p.code)), removeButton(p.name))));

    update($('players'), verified.map((p) => [p.name, p.code, p.lives, answered(p), asked(p), p.connected]), () => (verified.length
        ? verified.map((p) => h('li', { class: cls('person', asked(p) && (answered(p) ? 'answered' : 'missing'), p.lives <= 0 && 'out', !p.connected && 'away') },
            h('h3', { title: p.name }, p.name), h('span', { class: 'code' }, p.code),
            h('div', { class: 'stepper' },
                lifeButton(p.name, -1, p.lives <= 0), hearts(p.lives), lifeButton(p.name, 1, p.lives >= 5)),
            removeButton(p.name),
            h('small', {}, p.lives <= 0 ? 'Ausgeschieden' : !p.connected ? 'Nicht verbunden' : answered(p) && (!round.mini || round.answeringOpen) ? 'Hat geantwortet' : '')))
        : h('li', { class: 'muted' }, 'Noch niemand dabei. Schick den Einladungslink herum.')));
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
    const solution = round.revealed ? round.correctAnswer : null;
    update($('solution-area'), [round.id, solution], () => solutionBoard(solution, round.type));
    if (isPassive(round.type) || round.mini) {
        update(box, null, () => null);
        return;
    }
    update(box, [round.id, round.revealed, round.answeringOpen, round.revealedAnswers, round.marks, round.tally, players.map((p) => [p.name, p.answer])], () => {
        const anyAnswer = players.some((p) => hasValue(p.answer));
        return [
            !round.revealed && hasValue(round.correctAnswer) && h('p', { class: 'muted' }, 'Die Lösung ist hinterlegt und erscheint beim Auflösen.'),
            round.tally && tallyList(round.tally, (name) => (
                round.revealed && button('Leben abziehen', () => act('lives', { name, amount: -1 })))),
            (anyAnswer || round.revealed) && answerCards(players, {
                type: round.type,
                solution,
                marks: round.marks,
                total: round.answerCount,
                onMark: round.revealed && !['PLAYER_VOTE', 'OFFLINE_RESULTS'].includes(round.type)
                    ? (name, mark) => act('mark', { name, ...mark }) : null,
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
    update($('history-list'), state.history, () => state.history.map((q) => h('details', {},
        h('summary', {}, h('strong', {}, q.question), h('span', { class: 'muted' }, TYPE_LABELS[q.type])), pastQuestion(q, 'h3'))));
}

// --- Medien ------------------------------------------------------------------

function renderMedia(round) {
    $('image').hidden = !round.image;
    if (round.image) {
        if ($('image').getAttribute('src') !== round.image) $('image').src = round.image;
    } else $('image').removeAttribute('src');

    $('video').hidden = !round.video;
    if (round.video) $('video').href = `https://www.youtube.com/watch?v=${round.video}`;

    renderVideo(round);

    $('link').hidden = !round.link;
    if (round.link) { $('link').href = round.link; $('link').textContent = round.link; }

    audio.hidden = !round.audio;
    if (audio.dataset.round === round.id) return;
    audio.dataset.round = round.id;
    if (round.audio) audio.src = round.audio;
    else if (audio.hasAttribute('src')) { audio.removeAttribute('src'); audio.load(); }
}

/** Der Gamemaster bedient den Player hier, bei den Kandidaten läuft das Video genauso. */
function renderVideo(round) {
    $('video-lead').hidden = !round.video;
    $('video-hint').hidden = !round.video;
    if (video && video.roundId !== round.id) { video.player.destroy(); video = null; }
    if (!round.video) return;
    if (!video) {
        $('video-hint').textContent = 'Was du hier abspielst, pausierst oder spulst, passiert auch bei allen Kandidaten.';
        video = {
            roundId: round.id,
            player: leadVideo($('video-lead'), {
                videoId: round.video,
                cue: state.videoCue,
                send: (cue) => socket.emit('gm:action', { type: 'video', roundId: round.id, ...cue }),
                onError: (text) => { $('video-hint').textContent = text; },
            }),
        };
    }
    if (round.hidden && !video.hidden) video.player.pause();
    video.hidden = round.hidden;
}

function sendAudio() {
    if (!audio.hasAttribute('src')) return;
    socket.emit('gm:action', { type: 'audio', roundId: audio.dataset.round, playing: !audio.paused && !audio.ended, position: audio.currentTime });
}
for (const event of ['play', 'pause', 'seeked']) audio.addEventListener(event, sendAudio);

// --- Aktionen ----------------------------------------------------------------

$('countdown-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!$('countdown-start').hidden) act('countdown', { seconds: $('countdown-seconds').value });
});
$('countdown-stop').addEventListener('click', () => act('countdown'));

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

const fields = {
    MC: () => rowList('Antworten, auch mehrere dürfen richtig sein', 4, (list) => {
        const row = h('div', { class: 'option-row' }, textInput('Antwort', { 'data-option': true }),
            h('label', { class: 'correct' }, h('input', { type: 'checkbox', name: 'correct' }), 'Richtig'), removeRow(() => row, list, 2));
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
        labelled('Minimum (optional)', { id: 'q-min', inputmode: 'decimal' }), labelled('Maximum (optional)', { id: 'q-max', inputmode: 'decimal' }),
        labelled('Lösung (optional)', { id: 'q-solution', inputmode: 'decimal' }),
        h('p', { class: 'muted wide' }, 'Ohne Minimum und Maximum gibt es keinen Regler, sondern nur ein Feld für ganze Zahlen.')),
    TEXT: () => labelled('Musterlösung (optional)', { id: 'q-solution', maxlength: 500 }),
    LIST: () => h('div', { class: 'stack' },
        labelled('Wie viele Antworten?', { id: 'q-count', type: 'number', min: 1, max: 20, value: 5 }),
        rowList('Musterlösung (optional), gern mehr als verlangt', 3, (list) => {
            const row = h('div', { class: 'option-row plain' }, textInput('Mögliche Antwort', { 'data-option': true }), removeRow(() => row, list, 1));
            return row;
        }, 'Lösung hinzufügen', 50)),
    INFO: () => labelled('Link (optional, öffnet sich in einem neuen Tab)', { id: 'q-link', inputmode: 'url', maxlength: 2000, placeholder: 'https://' }),
    VIDEO_STREAM: () => labelled('YouTube-Link', { id: 'q-video', inputmode: 'url', placeholder: 'https://www.youtube.com/watch?v=…' }),
    PLAYER_VOTE: () => null,
    OFFLINE_RESULTS: () => h('fieldset', {}, h('legend', {}, 'Platzierungen'),
        h('p', { class: 'muted' }, 'Gleiche Plätze sind möglich. Wer nicht mitgespielt hat, bleibt leer.'),
        h('div', { class: 'offline-grid' }, state.players.filter((p) => p.isVerified && (p.lives > 0 || editing)).map((p) => labelled(p.name, {
            'data-player': p.name, type: 'number', min: 1, max: 60, inputmode: 'numeric', placeholder: 'Platz', value: editing ? p.answer ?? '' : '',
        })))),
};

const requiresText = ['TEXT', 'INFO'];

const groups = {
    question: { title: 'Frage stellen', types: ['TEXT', 'SEQUENCE', 'LIST', 'ESTIMATE', 'MATCHING', 'MC'] },
    vote: { title: 'Voting', types: ['PLAYER_VOTE'] },
    other: { title: 'Sonstiges', types: ['INFO', 'VIDEO_STREAM', 'OFFLINE_RESULTS'] },
    mini: { title: 'Minispiele', types: ['ASSOCIATION', 'WHO_WOULD', 'TOP_ANSWERS', 'SORTING'] },
    final: { title: 'Finalrunde', types: ['FINALE'] },
};
const formats = {
    TEXT: ['Textantwort', 'Freie Antwort eintippen'],
    SEQUENCE: ['Reihenfolge', 'Einträge richtig sortieren'],
    LIST: ['Aufzählen', 'Mehrere Antworten nennen'],
    ESTIMATE: ['Schätzen', 'Eine Zahl möglichst genau treffen'],
    MATCHING: ['Zuordnen', 'Zusammengehörige Paare finden'],
    MC: ['Multiple Choice', 'Eine oder mehrere Antworten auswählen'],
    PLAYER_VOTE: ['Voting', ''],
    INFO: ['Infos und Regeln', 'Text, Bild oder Link für alle zeigen'],
    VIDEO_STREAM: ['YouTube-Video', 'Video bei allen abspielen'],
    OFFLINE_RESULTS: ['Ergebnisse eintragen', 'Platzierungen aus einem Spiel außerhalb der Seite'],
    ASSOCIATION: ['Assoziationsspiel', 'Teams müssen ohne Absprache dasselbe schreiben'],
    WHO_WOULD: ['Wer würde ...', 'Ja oder Nein, und wie viele sagen Ja?'],
    TOP_ANSWERS: ['Welche Antwort war am häufigsten?', 'Teams suchen die fünf häufigsten Antworten von 100 Leuten'],
    SORTING: ['Einordnen', 'Reihum Begriffe an die richtige Stelle setzen'],
    FINALE: ['Finalrunde', ''],
};
const targetHints = {
    ESTIMATE: 'Wähle zwei Kandidaten, die gegeneinander schätzen. Ohne Auswahl schätzen alle.',
    PLAYER_VOTE: 'Wähle die beiden Kandidaten, zwischen denen alle entscheiden. Ohne Auswahl sind alle wählbar.',
};
const VOTE_TEXT = 'Wer soll ein Leben verlieren?';
let composeType = null;
let editing = false; // Platzierungen der laufenden Anzeige ändern statt etwas Neues starten

const tile = (title, text, onclick) => h('button', { type: 'button', class: 'tile', onclick }, h('strong', {}, title), text && h('span', {}, text));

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
    showPicker('Was möchtest du erstellen?', Object.values(groups).map((g) => tile(g.title, '', () => pickFormat(g))));
}

function pickFormat(group) {
    // Bei nur einem Format gibt es nichts auszuwählen.
    if (group.types.length === 1) compose(group.types[0], pickGroup);
    else showPicker(group.title, group.types.map((t) => tile(...formats[t], () => compose(t, () => pickFormat(group)))), pickGroup);
}

function compose(type, onBack) {
    // Wer zurückgeht und dasselbe Format wählt, behält seine Eingaben.
    miniForm = miniForms[type] ? openMiniForm(type) : null;
    if (miniForm) $('q-fields').replaceChildren(...miniForm.el);
    else if (type !== composeType || type === 'OFFLINE_RESULTS' || !$('q-fields').hasChildNodes()) $('q-fields').replaceChildren(...[fields[type]()].filter(Boolean));
    composeType = type;
    if (type === 'PLAYER_VOTE') $('q-text').value ||= VOTE_TEXT;
    else if ($('q-text').value === VOTE_TEXT) $('q-text').value = '';
    for (const el of [$('q-text').closest('.field'), $('q-media')]) el.hidden = editing || Boolean(miniForm);
    $('composer-back').hidden = editing;
    $('composer-clear').hidden = !miniForm;
    $('composer-start').textContent = editing ? 'Speichern' : 'Starten';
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
    (editing || miniForm ? $('q-fields').querySelector('input, select, textarea') : $('q-text')).focus();
}

let miniForm = null; // Formular des gewählten Minispiels: { type, el, read }
const draftKey = (type) => `ddf5-draft-${type}`;

/** Minispiele haben viel Text. Der Entwurf bleibt deshalb auch nach dem Neuladen der Seite erhalten. */
function openMiniForm(type) {
    let draft = {};
    try { draft = JSON.parse(store.get('localStorage', draftKey(type))) || {}; } catch { /* dann eben leer */ }
    const names = state.players.filter((p) => p.isVerified && p.lives > 0).map((p) => p.name);
    return { type, ...miniForms[type](names, draft) };
}

const saveDraft = () => { if (miniForm) store.set('localStorage', draftKey(miniForm.type), JSON.stringify(miniForm.read())); };
$('composer').addEventListener('input', saveDraft);
$('q-fields').addEventListener('click', () => setTimeout(saveDraft));
$('composer-clear').addEventListener('click', async () => {
    const { type } = miniForm;
    if (!(await confirmDialog({ title: 'Alles leeren?', text: 'Deine Eingaben für dieses Spiel gehen dabei verloren.', action: 'Leeren', danger: true }))) return;
    store.remove('localStorage', draftKey(type));
    compose(type, $('composer-back').onclick);
});

function editPlacements() {
    editing = true;
    $('composer').showModal();
    compose('OFFLINE_RESULTS');
}

function openComposer() {
    editing = false;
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

const placements = () => Object.fromEntries([...$('q-fields').querySelectorAll('[data-player]')].map((i) => [i.dataset.player, i.value]));

function readQuestion() {
    const type = composeType;
    if (miniForm) return { type, ...miniForm.read() };
    const question = { type, question: value('q-text') };
    if (targetHints[type]) question.targetPlayers = selected('target-list');
    const texts = (selector) => [...$('q-fields').querySelectorAll(selector)].map((i) => i.value.trim());
    if (type === 'MC' || type === 'SEQUENCE') question.options = texts('[data-option]').filter(Boolean);
    if (type === 'MC') {
        question.correctAnswer = [...$('q-fields').querySelectorAll('[name=correct]:checked')]
            .map((box) => box.closest('.option-row').querySelector('[data-option]').value.trim());
    }
    if (type === 'MATCHING') {
        const rights = texts('[data-right]');
        question.pairs = texts('[data-left]').map((left, i) => ({ left, right: rights[i] }));
    }
    if (type === 'ESTIMATE') Object.assign(question, { min: value('q-min'), max: value('q-max') });
    if (type === 'LIST') Object.assign(question, { answerCount: value('q-count'), correctAnswer: texts('[data-option]') });
    if (type === 'INFO') question.link = value('q-link');
    if (type === 'OFFLINE_RESULTS') question.placements = placements();
    if (type === 'VIDEO_STREAM') question.video = value('q-video');
    if (['ESTIMATE', 'TEXT'].includes(type)) question.correctAnswer = value('q-solution');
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
        let res;
        if (editing) {
            res = await request('gm:action', { type: 'placements', placements: placements() });
        } else {
            const question = readQuestion();
            if (!miniForm) [question.image, question.audio] = [await mediaRef('image'), await mediaRef('audio')];
            res = await request('gm:action', { type: 'start', question });
        }
        if (!res.ok) throw new Error(res.error);
        $('composer').close();
        if (editing) return;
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
