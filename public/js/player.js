import {
    $, h, cls, hasValue, store, lamps, formatAnswer, formatNumber, solutionBoard, answerCards, tallyList, toast, timer, confirmDialog, connect,
} from './common.js';

function nameFromUrl() {
    const part = window.location.pathname.replace(/\/+$/, '').split('/').pop();
    try { return decodeURIComponent(part); } catch { return part; }
}

const { socket, request } = connect();
const audio = $('audio');
const showTime = timer($('timer'));

let username = nameFromUrl();
let joined = false;
let state = null;
let shownKey = '';
const codeKey = () => `ddf5-code-${username.toLocaleLowerCase('de')}`;

// --- Anmeldung ---------------------------------------------------------------

function showLogin(title, text, { form = true } = {}) {
    joined = false;
    shownKey = '';
    stopAudio();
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

const inputs = {
    MC({ round, you }) {
        return h('div', { class: 'choices' }, round.options.map((option) => h('button', {
            type: 'button', class: 'choice', 'data-choice': option, 'aria-pressed': String(you.answer === option), onclick: () => send(option),
        }, option)));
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
        const items = [...(Array.isArray(you.answer) ? you.answer : round.options)];
        const list = h('ol', { class: 'sequence' });
        const move = (from, to) => {
            [items[from], items[to]] = [items[to], items[from]];
            draw();
            const row = list.children[to];
            (row.querySelector(`[data-dir="${to < from ? 'up' : 'down'}"]:not(:disabled)`) || row.querySelector('button:not(:disabled)')).focus();
        };
        const draw = () => list.replaceChildren(...items.map((item, i) => h('li', {},
            h('span', { class: 'pos' }, String(i + 1)), h('span', {}, item),
            h('button', { type: 'button', class: 'btn icon', 'data-dir': 'up', 'aria-label': `${item} nach oben`, disabled: i === 0, onclick: () => move(i, i - 1) }, '↑'),
            h('button', { type: 'button', class: 'btn icon', 'data-dir': 'down', 'aria-label': `${item} nach unten`, disabled: i === items.length - 1, onclick: () => move(i, i + 1) }, '↓'))));
        draw();
        return [list, submitButton(() => send(items))];
    },

    MATCHING({ round, you }) {
        const selects = round.lefts.map((left) => {
            const select = h('select', { 'aria-label': `Passt zu ${left}` },
                h('option', { value: '' }, 'Bitte wählen'), round.rights.map((r) => h('option', { value: r }, r)));
            select.value = you.answer?.[left] ?? '';
            return [left, select];
        });
        return [
            h('ul', { class: 'match' }, selects.map(([left, select]) => h('li', {}, h('strong', {}, left), select))),
            submitButton(() => {
                const open = selects.find(([, s]) => !s.value);
                if (open) {
                    open[1].focus();
                    toast('Ordne erst alles zu.', { bad: true });
                } else send(Object.fromEntries(selects.map(([l, s]) => [l, s.value])));
            }),
        ];
    },

    PLAYER_VOTE({ players, history, you }) {
        const candidates = players.filter((p) => p.lives > 0 && p.name !== you.name);
        if (!candidates.length) return h('p', { class: 'notice' }, 'Es gibt gerade niemanden, für den du stimmen kannst.');
        return h('ul', { class: 'votes' }, candidates.map(({ name }) => h('li', { class: 'vote', 'data-vote': name },
            h('div', { class: 'vote-head' }, h('h3', {}, name),
                h('button', { type: 'button', class: 'btn', 'data-choice': name, 'aria-pressed': 'false', 'aria-label': `Für ${name} stimmen`, onclick: () => send(name) }, 'Stimmen')),
            history.length > 0 && h('details', {}, h('summary', {}, 'Antworten ansehen'),
                h('dl', { class: 'past' }, history.map((q) => h('div', {},
                    h('dt', {}, q.question),
                    h('dd', {}, formatAnswer(Object.hasOwn(q.answers, name) ? q.answers[name] : null, q.type)))))))));
    },
};

// --- Darstellung -------------------------------------------------------------

function viewName({ round, you }) {
    if (round.type === 'WAITING') return 'waiting';
    if (round.type === 'INFO' || round.type === 'VIDEO_STREAM') {
        return !round.targetPlayers.length || round.targetPlayers.includes(you.name) ? 'info' : 'spectator';
    }
    if (round.revealed || round.revealedAnswers.length) return 'results';
    if (you.lives <= 0) return 'out';
    if (!you.canAnswer) return 'spectator';
    if (round.type === 'OFFLINE_RESULTS') return 'offline';
    if (!round.answeringOpen) return 'closed';
    return round.isInputBlocked ? 'blocked' : 'answer';
}

const notice = (title, text, kind) => h('div', { class: cls('notice', kind) }, h('h2', {}, title), text && h('p', {}, text));

const views = {
    waiting: () => null,
    info: () => null,
    blocked: () => notice('Die Eingabe ist noch gesperrt', 'Gleich darfst du antworten.'),
    answer: (s) => inputs[s.round.type](s),
    closed: ({ you, round }) => notice('Die Abgabe ist beendet', you.hasAnswered ? `Deine Antwort: ${formatAnswer(you.answer, round.type)}` : 'Du hast nicht geantwortet.'),
    offline: () => notice('Schau zum Gamemaster', 'Die Ergebnisse werden gerade eingetragen.'),
    spectator: () => notice('Du schaust diesmal zu', 'Das hier ist nur für andere Kandidaten.'),
    out: () => notice('Du bist ausgeschieden', 'Du hast keine Leben mehr und schaust ab jetzt zu.', 'out'),
    results: ({ round, players }) => [
        solutionBoard(round.correctAnswer, round.type),
        round.tally && tallyList(round.tally),
        // Bei Abstimmungen zeigt schon die Auszählung alles, was öffentlich ist.
        round.type !== 'PLAYER_VOTE' && answerCards(players, { type: round.type, solution: round.correctAnswer, order: round.revealedAnswers }),
    ],
};

function render() {
    const { round, players, you } = state;
    const view = viewName(state);
    $('round-no').textContent = `Runde ${state.roundNumber}`;
    renderLives($('my-lives'), you.lives);
    renderPodiums(players);
    syncAudio();
    showTime(round);
    renderQuestion(view, round);

    // Eingaben nur neu aufbauen, wenn sich etwas Sichtbares ändert, damit nichts Getipptes verloren geht.
    const extra = view === 'answer' && round.type === 'PLAYER_VOTE' ? players.filter((p) => p.lives > 0).map((p) => p.name)
        : view === 'results' ? [round.tally, players.map((p) => [p.name, p.answer])]
            : view === 'closed' ? you.answer : null;
    const key = JSON.stringify([round.id, view, extra]);
    if (key !== shownKey) {
        shownKey = key;
        $('answer-area').replaceChildren(...[views[view](state)].flat().filter(Boolean));
    }

    const answered = view === 'answer' && you.hasAnswered;
    const eligible = players.filter((p) => p.lives > 0 && (!round.targetPlayers.length || round.targetPlayers.includes(p.name)));
    const progress = `${eligible.filter((p) => p.hasAnswered).length} von ${eligible.length} haben abgegeben.`;
    $('sent').textContent = view !== 'answer' ? '' : answered ? `Deine Antwort ist da, du kannst sie noch ändern. ${progress}` : progress;
    for (const button of document.querySelectorAll('[data-choice]')) {
        const chosen = answered && button.dataset.choice === you.answer;
        button.setAttribute('aria-pressed', String(chosen));
        const card = button.closest('.vote');
        if (card) {
            card.classList.toggle('chosen', chosen);
            button.classList.toggle('primary', chosen);
            button.textContent = chosen ? 'Gewählt' : 'Stimmen';
        }
    }
}

let shownQuestion = '';

/** Getrennt vom Antwortbereich, damit ein aufgedecktes Bild keine Eingaben verwirft und ein Video nicht neu startet. */
function renderQuestion(view, round) {
    const key = JSON.stringify([round.id, view === 'waiting', round.question, round.image, round.hasHiddenImage, round.video]);
    if (key === shownQuestion) return;
    shownQuestion = key;
    const waiting = view === 'waiting';
    const text = waiting ? 'Gleich geht es weiter' : round.question ?? 'Die Frage kommt gleich';
    $('question-area').replaceChildren(...[
        text && h('h1', { class: cls('question', text.length > 90 && 'long') }, text),
        waiting && h('p', { class: 'muted' }, 'Der Gamemaster bereitet die nächste Frage vor.'),
        round.image && h('img', { class: 'q-image', src: round.image, alt: 'Bild zur Frage' }),
        round.hasHiddenImage && h('p', { class: 'hidden-image' }, 'Das Bild ist noch verdeckt'),
        round.video && h('iframe', {
            class: 'video', title: 'Video', allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true,
            src: `https://www.youtube-nocookie.com/embed/${round.video}?autoplay=1&playsinline=1`,
        }),
    ].filter(Boolean));
}

/** Lampen bleiben dieselben Elemente, damit das Erlöschen sichtbar überblendet. */
function renderLives(slot, lives) {
    const current = slot.firstElementChild;
    if (!current || current.children.length < lives) {
        slot.replaceChildren(lamps(lives, slot.id === 'my-lives'));
        return;
    }
    current.setAttribute('aria-label', `${lives} Leben`);
    [...current.children].forEach((el, i) => el.classList.toggle('on', i < lives));
}

const podiums = new Map();

function renderPodiums(players) {
    const names = new Set(players.map((p) => p.name));
    for (const [name, el] of podiums) {
        if (!names.has(name)) { el.remove(); podiums.delete(name); }
    }
    for (const p of players) {
        let el = podiums.get(p.name);
        if (!el) {
            el = h('li', {}, h('span', { class: 'name', title: p.name }, p.name), h('span', { class: 'lives' }), h('small'));
            podiums.set(p.name, el);
            $('podiums').append(el);
        }
        const answered = p.hasAnswered && !state.round.revealed;
        el.className = cls('podium', p.name === username && 'me', answered && 'answered', p.lives <= 0 && 'out', !p.connected && 'away');
        renderLives(el.children[1], p.lives);
        el.children[2].textContent = p.lives <= 0 ? 'Ausgeschieden' : !p.connected ? 'Nicht verbunden' : answered ? 'Hat geantwortet' : p.name === username ? 'Das bist du' : 'Im Spiel';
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
audio.addEventListener('loadedmetadata', followCue);
audio.addEventListener('ended', () => setAudioStatus('Audio ist zu Ende'));
audio.addEventListener('error', () => { if (audio.hasAttribute('src')) setAudioStatus('Das Audio lässt sich nicht laden.'); });
$('audio-enable').addEventListener('click', followCue);
$('audio-volume').addEventListener('input', (e) => { audio.volume = Number(e.target.value); });
