import {
    $, h, cls, hasValue, store, updateHearts, formatAnswer, formatNumber, solutionBoard, answerCards, pastQuestion, tallyList, toast, timer, countdown, confirmDialog, connect, TYPE_LABELS,
} from './common.js';
import { sortable } from './sortable.js';
import { followVideo } from './youtube.js';
import { miniInputs, miniViews } from './mini/player.js';

function nameFromUrl() {
    const part = window.location.pathname.replace(/\/+$/, '').split('/').pop();
    try { return decodeURIComponent(part); } catch { return part; }
}

const { socket, request } = connect();
const audio = $('audio');
const showTime = timer($('timer'));
const showCountdown = countdown($('countdown'));

let username = nameFromUrl();
let joined = false;
let video = null; // eingebettetes YouTube-Video, das dem Gamemaster folgt
let state = null;
const codeKey = () => `ddf5-code-${username.toLocaleLowerCase('de')}`;

// --- Anmeldung ---------------------------------------------------------------

function showLogin(title, text, { form = true } = {}) {
    joined = false;
    delete shownAreas['answer-area']; // nach einer neuen Anmeldung frisch aufbauen
    stopAudio();
    video?.destroy();
    video = null;
    delete shownAreas['question-area'];
    $('game').hidden = true;
    $('login').hidden = false;
    $('login-title').textContent = title;
    $('login-text').textContent = text;
    $('login-form').hidden = !form;
    if (form) $('code').focus();
}

async function join(code) {
    const res = await request('player:join', { name: username, code });
    if (!res.ok) {
        if ($('game').hidden) {
            showLogin(`Hallo ${username}`, 'Der Gamemaster nennt dir deinen Code.');
            $('login-error').textContent = res.error;
        }
        return;
    }
    username = res.name;
    if (res.joined) {
        joined = true;
        store.set('localStorage', codeKey(), code);
        $('code').value = '';
        $('login-error').textContent = '';
        $('login').hidden = true;
        $('game').hidden = false;
        if (state) render();
        return;
    }
    if (res.wrongCode) store.remove('localStorage', codeKey());
    showLogin(`Hallo ${username}`, 'Der Gamemaster nennt dir deinen Code.');
    $('login-error').textContent = '';
}

socket.on('connect', () => join(store.get('localStorage', codeKey()) || undefined));

$('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = $('code').value.trim();
    await join(code);
    if (!joined && !$('login-error').textContent) {
        $('login-error').textContent = 'Der Code stimmt nicht.';
        $('code').select();
    }
});

socket.on('session:ended', async ({ reason }) => {
    store.remove('localStorage', codeKey());
    state = null;
    if (reason === 'removed') {
        showLogin('Du bist raus', 'Der Gamemaster hat dich aus dem Spiel entfernt.', { form: false });
        return;
    }
    await join();
    if (!joined) $('login-text').textContent = 'Ein neues Spiel beginnt. Der Gamemaster nennt dir deinen neuen Code.';
});

socket.on('state', (next) => {
    state = next;
    if (joined) render();
});

// --- Antworten ---------------------------------------------------------------

async function send(answer) {
    const res = await request('player:answer', { roundId: state.round.id, answer });
    if (!res.ok) toast(res.error, { bad: true });
    return res.ok;
}

const submitButton = (onclick) => h('button', { type: 'button', class: 'btn primary big', onclick }, 'Antwort abgeben');

/** Schätzen ohne Bereich: nur ein Feld für ganze Zahlen. */
function openEstimate(you) {
    const number = h('input', { type: 'number', step: 1, 'aria-label': 'Deine Schätzung', placeholder: '?', value: you.answer ?? '' });
    // Tausenderpunkte würden sonst als Komma gelesen: 1.000 wäre 1.
    number.addEventListener('beforeinput', (e) => { if (e.data && /[^\d-]/.test(e.data)) e.preventDefault(); });
    const submit = () => {
        if (number.value === '') number.focus();
        else send(Number(number.value));
    };
    number.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    return [h('div', { class: 'estimate' }, number), h('p', { class: 'hint' }, 'Gib eine ganze Zahl ein, ohne Punkt und Komma.'), submitButton(submit)];
}

const dragHint = () => h('p', { class: 'hint' }, 'Zieh die Karten an ihren Platz oder nutze die Pfeile.');

const inputs = {
    MC({ round, you }) {
        const chosen = new Set(you.answer ?? []);
        return [
            h('p', { class: 'hint' }, 'Du kannst mehrere Antworten auswählen.'),
            h('div', { class: 'choices' }, round.options.map((option) => h('button', {
                type: 'button', class: 'choice', 'aria-pressed': String(chosen.has(option)),
                onclick: (e) => {
                    if (!chosen.delete(option)) chosen.add(option);
                    e.currentTarget.setAttribute('aria-pressed', String(chosen.has(option)));
                },
            }, option))),
            submitButton(() => (chosen.size ? send([...chosen]) : toast('Wähle mindestens eine Antwort aus.', { bad: true }))),
        ];
    },

    TEXT({ you }) {
        const field = h('textarea', { 'aria-label': 'Deine Antwort', maxlength: 500, placeholder: 'Deine Antwort', value: you.answer ?? '' });
        return [field, submitButton(() => (field.value.trim() ? send(field.value) : field.focus()))];
    },

    LIST({ round, you }) {
        const list = Array.from({ length: round.answerCount }, (_, i) => h('input', {
            'aria-label': `Antwort ${i + 1}`, placeholder: `Antwort ${i + 1}`, maxlength: 200, autocomplete: 'off', value: you.answer?.[i] ?? '',
        }));
        return [
            h('div', { class: 'list-inputs' }, list),
            submitButton(async () => {
                const filled = list.map((i) => i.value.trim()).filter(Boolean);
                if (!filled.length) { list[0].focus(); return; }
                if (filled.length < list.length && !(await confirmDialog({
                    title: 'Schon abgeben?', text: `Du hast ${filled.length} von ${list.length} Feldern ausgefüllt.`, action: 'Trotzdem abgeben',
                }))) return;
                send(filled);
            }),
        ];
    },

    ESTIMATE({ round, you }) {
        if (round.min === null) return openEstimate(you);
        const step = Number.isInteger(round.min) && Number.isInteger(round.max) ? 1 : 'any';
        const range = { min: round.min, max: round.max };
        const number = h('input', { type: 'number', step: 'any', inputmode: 'decimal', 'aria-label': 'Deine Schätzung', placeholder: '?', ...range });
        const slider = h('input', { type: 'range', step, 'aria-label': 'Schätzung per Regler', ...range });
        slider.value = you.answer ?? (round.min + round.max) / 2;
        if (hasValue(you.answer)) number.value = you.answer;
        slider.addEventListener('input', () => { number.value = slider.value; });
        number.addEventListener('input', () => { if (number.value) slider.value = number.value; });
        const submit = () => (number.value === '' ? number.focus() : send(Number(number.value)));
        number.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
        return [
            h('div', { class: 'estimate' }, number, slider,
                h('div', { class: 'bounds' }, h('span', {}, formatNumber(round.min)), h('span', {}, formatNumber(round.max)))),
            submitButton(submit),
        ];
    },

    SEQUENCE({ round, you }) {
        const list = sortable({ labels: round.options.map((_, i) => String(i + 1)), items: you.answer ?? round.options });
        return [dragHint(), list.el, submitButton(() => send(list.value()))];
    },

    MATCHING({ round, you }) {
        const list = sortable({
            labels: round.lefts, items: you.answer ? round.lefts.map((l) => you.answer[l]) : round.rights, swap: true,
        });
        return [dragHint(), list.el, submitButton(() => {
            const rights = list.value();
            send(Object.fromEntries(round.lefts.map((l, i) => [l, rights[i]])));
        })];
    },

    PLAYER_VOTE({ round, players }) {
        const candidates = votable(round, players);
        if (!candidates.length) return h('p', { class: 'notice' }, 'Es gibt gerade niemanden, für den du stimmen kannst.');
        return h('div', { class: 'choices' }, candidates.map(({ name }) => h('button', {
            type: 'button', class: 'choice', 'data-vote': name, 'aria-pressed': 'false', onclick: () => send(name),
        }, name)));
    },
};

const votable = (round, players) => players.filter((p) => p.lives > 0
    && (!round.targetPlayers.length || round.targetPlayers.includes(p.name)));

// --- Darstellung -------------------------------------------------------------

function viewName({ round, you }) {
    if (round.type === 'WAITING') return 'waiting';
    if (round.mini) return round.answeringOpen && you.canAnswer ? 'answer' : 'mini';
    if (round.type === 'INFO' || round.type === 'VIDEO_STREAM') return round.hidden ? 'waiting' : 'info';
    if (round.revealed || round.revealedAnswers.length) return 'results';
    if (you.lives <= 0) return 'out';
    if (!you.canAnswer) return 'spectator';
    if (!round.answeringOpen) return 'closed';
    return round.isInputBlocked ? 'blocked' : 'answer';
}

const notice = (title, text, kind) => h('div', { class: cls('notice', kind) }, h('h2', {}, title), text && h('p', {}, text));

const views = {
    waiting: () => null,
    info: () => null,
    blocked: () => notice('Die Eingabe ist noch gesperrt', 'Gleich darfst du antworten.'),
    answer: (s) => (s.round.mini ? miniInputs[s.round.type](s, send, submitButton) : inputs[s.round.type](s)),
    mini: (s) => miniViews[s.round.type](s),
    closed: ({ you, round }) => notice('Die Abgabe ist beendet', you.hasAnswered ? `Deine Antwort: ${formatAnswer(you.answer, round.type)}` : 'Du hast nicht geantwortet.'),
    spectator: () => notice('Du schaust diesmal zu', 'Beim Stechen sind nur andere Kandidaten dran.'),
    out: () => notice('Du bist ausgeschieden', 'Du hast keine Leben mehr und schaust ab jetzt zu.', 'out'),
    results: ({ round, players }) => [
        round.tally && tallyList(round.tally),
        // Bei Abstimmungen zeigt schon die Auszählung alles, was öffentlich ist.
        round.type !== 'PLAYER_VOTE' && answerCards(players, {
            type: round.type, solution: round.correctAnswer, marks: round.marks, total: round.answerCount, order: round.revealedAnswers,
        }),
    ],
};

function render() {
    const { round, players, you } = state;
    const view = viewName(state);
    $('round-no').textContent = `Runde ${state.roundNumber}`;
    renderPlayers(players, round);
    syncAudio();
    showTime(round);
    showCountdown(round);
    renderQuestion(view, round);
    video?.apply(state.videoCue);

    // Eigener Bereich, damit die Lösung beim Setzen von Häkchen nicht neu aufleuchtet.
    updateArea('solution-area', [round.id, round.correctAnswer], () => solutionBoard(round.correctAnswer, round.type));
    const past = round.type === 'PLAYER_VOTE' ? state.history : [];
    updateArea('history', past, () => past.length > 0 && [h('h2', {}, 'Antworten dieser Runde'), past.map(historyEntry)]);

    // Eingaben nur neu aufbauen, wenn sich etwas Sichtbares ändert, damit nichts Getipptes verloren geht.
    const extra = view === 'answer' && round.type === 'PLAYER_VOTE' ? votable(round, players).map((p) => p.name)
        : view === 'results' ? [round.revealed, round.marks, round.tally, players.map((p) => [p.name, p.answer])]
            : view === 'closed' ? you.answer : view === 'mini' ? round.mini : null;
    updateArea('answer-area', [round.id, view, extra], () => views[view](state));

    const answered = view === 'answer' && you.hasAnswered;
    const eligible = players.filter((p) => mayAnswer(round, p));
    const progress = `${eligible.filter((p) => p.hasAnswered).length} von ${eligible.length} haben abgegeben.`;
    $('sent').textContent = view !== 'answer' ? '' : answered ? `Deine Antwort ist da, du kannst sie noch ändern. ${progress}` : progress;
    for (const button of document.querySelectorAll('[data-vote]')) {
        button.setAttribute('aria-pressed', String(answered && button.dataset.vote === you.answer));
    }
}

const mayAnswer = (round, p) => p.lives > 0 && (round.mini ? round.mini.participants.includes(p.name)
    : round.type === 'PLAYER_VOTE' || !round.targetPlayers.length || round.targetPlayers.includes(p.name));

const historyEntry = (q) => h('details', {},
    h('summary', {}, h('strong', {}, q.question), h('span', { class: 'muted' }, TYPE_LABELS[q.type])), pastQuestion(q, 'h3'));

const shownAreas = {};

/** Ersetzt einen Bereich nur, wenn sich seine Daten geändert haben. */
function updateArea(id, data, build) {
    const key = JSON.stringify(data);
    if (shownAreas[id] === key) return;
    shownAreas[id] = key;
    $(id).replaceChildren(...[build()].flat(3).filter(Boolean));
}

/** Getrennt vom Antwortbereich, damit ein aufgedecktes Bild keine Eingaben verwirft und ein Video nicht neu startet. */
function renderQuestion(view, round) {
    const waiting = view === 'waiting';
    const { started } = state;
    updateArea('question-area', [round.id, waiting, started, round.question, round.image, round.hasHiddenImage, round.video, round.link], () => {
        video?.destroy();
        video = round.video ? followVideo(round.video) : null;
        if (waiting) {
            return started
                ? [h('h1', { class: 'question' }, 'Gleich geht es weiter'), h('p', { class: 'muted' }, 'Der Gamemaster bereitet die nächste Frage vor.')]
                : [h('h1', { class: 'question' }, 'Schön, dass du da bist!'), h('p', { class: 'muted' }, 'Es geht gleich los. Mach dich bereit!')];
        }
        const text = round.question ?? 'Die Frage kommt gleich';
        return [
            h('h1', { class: cls('question', text.length > 90 && 'long') }, text),
            round.targetPlayers.length > 0 && h('p', { class: 'muted' }, `Stechen zwischen ${round.targetPlayers.join(' und ')}`),
            round.link && h('a', { class: 'btn primary link', href: round.link, target: '_blank', rel: 'noopener noreferrer' }, `${new URL(round.link).hostname} öffnen`),
            round.image && h('img', { class: 'q-image', src: round.image, alt: 'Bild zur Frage' }),
            round.hasHiddenImage && h('p', { class: 'hidden-image' }, 'Das Bild ist noch verdeckt'),
            video?.el,
        ];
    });
}

const rows = new Map();

function renderPlayers(players, round) {
    const names = new Set(players.map((p) => p.name));
    for (const [name, el] of rows) {
        if (!names.has(name)) { el.remove(); rows.delete(name); }
    }
    for (const p of players) {
        let el = rows.get(p.name);
        if (!el) {
            el = h('li', {}, h('h3', { title: p.name }, p.name), h('span'), h('small'));
            rows.set(p.name, el);
            $('players').append(el);
        }
        const answered = p.hasAnswered && !round.revealed;
        const asked = round.answeringOpen && mayAnswer(round, p);
        el.className = cls('person', p.name === username && 'me', asked && (answered ? 'answered' : 'missing'), p.lives <= 0 && 'out', !p.connected && 'away');
        updateHearts(el.children[1], p.lives);
        el.children[2].textContent = p.lives <= 0 ? 'Ausgeschieden' : !p.connected ? 'Nicht verbunden' : answered && (!round.mini || round.answeringOpen) ? 'Hat geantwortet' : '';
    }
}

// --- Audio -------------------------------------------------------------------

let cue = null; // { playing, position, at }

function stopAudio() {
    cue = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    $('audio-bar').hidden = true;
}

function syncAudio() {
    const src = state.round.audio;
    if (!src) {
        if (audio.hasAttribute('src')) stopAudio();
        return;
    }
    if (audio.getAttribute('src') === src && !$('audio-bar').hidden) return;
    audio.src = src;
    $('audio-bar').hidden = false;
    applyCue(state.audio);
}

const cuePosition = () => cue.position + (cue.playing ? (performance.now() - cue.at) / 1000 : 0);

function applyCue(next) {
    if (!next || !audio.hasAttribute('src')) return;
    cue = { ...next, at: performance.now() };
    followCue();
}

async function followCue() {
    if (!cue) return;
    const position = cuePosition();
    // Ist der Titel vorbei, würde play() ihn sonst von vorn beginnen.
    const over = Number.isFinite(audio.duration) && position >= audio.duration;
    if (Math.abs(audio.currentTime - position) > 0.4) audio.currentTime = position;
    if (!cue.playing || over) {
        audio.pause();
        setAudioStatus(over ? 'Audio ist zu Ende' : 'Audio wartet auf den Start');
        return;
    }
    try {
        await audio.play();
        setAudioStatus('Audio läuft');
    } catch (e) {
        if (e.name === 'NotAllowedError') setAudioStatus('Dein Browser blockiert den Ton.', true);
        else if (e.name !== 'AbortError') setAudioStatus('Das Audio lässt sich nicht abspielen.');
    }
}

function setAudioStatus(text, blocked = false) {
    $('audio-status').textContent = text;
    $('audio-enable').hidden = !blocked;
}

socket.on('audio', applyCue);
socket.on('video', (cue) => video?.apply(cue, 0.5));
audio.addEventListener('loadedmetadata', followCue);
audio.addEventListener('ended', () => setAudioStatus('Audio ist zu Ende'));
audio.addEventListener('error', () => { if (audio.hasAttribute('src')) setAudioStatus('Das Audio lässt sich nicht laden.'); });
$('audio-enable').addEventListener('click', followCue);
$('audio-volume').addEventListener('input', (e) => { audio.volume = Number(e.target.value); });
