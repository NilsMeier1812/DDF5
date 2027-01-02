import { h, cls, button, update, resultList } from '../common.js';
import { teamScores, strikes, topStatus, sideList, teamAnswers } from './parts.js';

/**
 * Steuerung der Minispiele für den Gamemaster.
 * act(aktion, daten) schickt eine Aktion, once(aktion, daten) schützt zusätzlich vor Doppelklicks.
 */

const tick = (on, label, onclick, { focus, disabled = false } = {}) => h('button', {
    type: 'button', class: 'mark', 'aria-pressed': String(on), 'data-focus': focus, disabled, onclick,
}, h('span', { class: 'tick', 'aria-hidden': 'true' }, on ? '✓' : ''), label);

const undoButton = (mini, once) => mini.canUndo && button('Letzten Schritt zurücknehmen', () => once('undo'));

// Schon getippter nächster Text, damit er beim Auflösen nicht verloren geht
let nextPrompt = { key: null, text: '' };

/** Eingabe für die nächste Kategorie oder Aussage, vorausgefüllt mit dem nächsten vorbereiteten Text. */
function askForm(mini, { label, placeholder, once }) {
    const number = mini.steps.length + 1;
    if (number > 20) return h('p', { class: 'muted' }, 'Mehr als 20 Runden gehen nicht.');
    const key = `${label}-${number}-${mini.queue.join('|')}`;
    const input = h('input', {
        maxlength: 200, autocomplete: 'off', placeholder, 'data-focus': 'prompt',
        value: nextPrompt.key === key ? nextPrompt.text : mini.queue[0] ?? '',
        oninput: () => { nextPrompt = { key, text: input.value }; },
    });
    return h('form', {
        class: 'ask', novalidate: true,
        onsubmit: (e) => { e.preventDefault(); if (!input.value.trim()) { input.focus(); return; } nextPrompt.key = null; once('ask', { prompt: input.value }); },
    }, h('label', { class: 'field' }, `${label} ${number}`, input), h('button', { class: cls('btn', number === 1 && 'primary') }, number === 1 ? 'Starten' : 'Als Nächstes stellen'),
    mini.queue.length > 0 && h('p', { class: 'muted' }, mini.queue.length === 1 ? 'Das ist der letzte vorbereitete Text.' : `${mini.queue.length} sind vorbereitet.`));
}

const same = (team, answers) => {
    const given = team.players.map((n) => (Object.hasOwn(answers, n) ? answers[n].trim().toLocaleLowerCase('de') : null));
    return given.length > 1 && given[0] && given.every((a) => a === given[0]);
};

const panels = {
    ASSOCIATION: {
        controls: (mini, { act, once }) => (mini.phase === 'results'
            ? [h('div', { class: 'row' }, button('Zurück zum Spiel', () => act('resume')))]
            : [askForm(mini, { label: 'Kategorie', placeholder: 'Nennt mir eine Farbe', once }),
                mini.steps.length > 0 && h('div', { class: 'row' }, button('Ergebnisse präsentieren', () => act('results')))]),
        board(mini, { act }) {
            const teamCard = (step, index, mark) => mini.teams.map((t, i) => {
                const right = step.right.includes(i);
                return h('div', { class: cls('answer', right && 'good') }, h('h3', {}, t.name), teamAnswers(t, step.answers),
                    same(t, step.answers) && h('p', { class: 'verdict' }, 'Alle haben dasselbe geschrieben'),
                    mark && tick(right, 'Zählt', () => act('mark', { step: index, team: i, correct: !right }), { focus: `mark-${index}-${i}` }));
            });
            if (mini.phase === 'play') {
                if (!mini.steps.length) return [h('p', { class: 'muted' }, 'Sobald du eine Kategorie stellst, können alle antworten.'), teamScores(mini.teams, mini.scores)];
                return h('div', { class: 'answers' }, teamCard(mini.steps.at(-1), mini.steps.length - 1, false));
            }
            return [
                h('p', { class: 'muted' }, 'Deck eine Kategorie nach der anderen auf und setz den Haken, wenn die Antworten zusammenpassen.'),
                teamScores(mini.teams, mini.scores),
                mini.steps.map((s, i) => h('section', { class: cls('mini-step', s.shown && 'shown') },
                    h('div', { class: 'row' }, h('h2', {}, `${i + 1}. ${s.prompt}`),
                        h('button', { type: 'button', class: cls('btn', !s.shown && 'primary'), 'data-focus': `show-${i}`, onclick: () => act('show', { step: i, shown: !s.shown }) }, s.shown ? 'Verbergen' : 'Aufdecken')),
                    h('div', { class: 'answers' }, teamCard(s, i, true)))),
            ];
        },
    },

    WHO_WOULD: {
        controls: (mini, { act, once }) => (mini.phase === 'results'
            ? [h('div', { class: 'row' }, button('Zurück zum Spiel', () => act('resume')))]
            : [mini.steps.length > 0 && !mini.steps.at(-1).shown && h('div', { class: 'row' }, button('Aussage auflösen', () => once('resolve'), 'primary')),
                askForm(mini, { label: 'Aussage', placeholder: 'Ich bin einer der drei Sportlichsten in der Gruppe', once }),
                mini.steps.length > 0 && h('div', { class: 'row' }, button('Endstand zeigen', () => act('results')))]),
        board(mini) {
            if (mini.phase === 'results') return [h('h2', {}, 'Endstand'), resultList(mini.standings)];
            const step = mini.steps.at(-1);
            if (!step) return h('p', { class: 'muted' }, 'Sobald du eine Aussage stellst, können alle antworten.');
            const given = mini.participants.filter((n) => Object.hasOwn(step.answers, n));
            return [
                h('p', { class: 'count' }, step.shown ? `${mini.outcome.yes} haben Ja gesagt` : `Bisher ${mini.outcome.yes} mal Ja`),
                h('div', { class: 'answers' }, given.map((n) => h('div', { class: 'answer' }, h('h3', {}, n), h('p', {}, `${step.answers[n].yes ? 'Ja' : 'Nein'}, tippt auf ${step.answers[n].guess}`),
                    step.shown && h('p', { class: 'verdict' }, `Punkte: ${mini.outcome.rows.find((r) => r.name === n).points}`)))),
                h('details', {}, h('summary', {}, 'Zwischenstand (nur für dich)'), resultList(mini.standings)),
            ];
        },
    },

    TOP_ANSWERS: {
        controls: (mini, { once }) => [h('div', { class: 'row' },
            ['play', 'steal'].includes(mini.phase) && button('Falsch oder nicht vorhanden', () => once('wrong'), 'danger'),
            mini.phase === 'done' && button(mini.index + 1 < mini.categories.length ? 'Nächste Kategorie' : 'Endstand zeigen', () => once('next'), 'primary'),
            undoButton(mini, once))],
        board(mini, { once }) {
            if (mini.phase === 'end') return [h('h2', {}, 'Endstand'), resultList(mini.standings)];
            const open = mini.phase !== 'done';
            return [
                h('p', { class: cls('turn-banner', mini.phase) }, topStatus(mini)),
                h('p', { class: 'muted' }, mini.phase === 'done' ? 'Du kannst die restlichen Felder noch zeigen. Punkte gibt es dafür nicht mehr.'
                    : `Klick auf eine Antwort, sobald sie genannt wurde. Kategorie ${mini.index + 1} von ${mini.categories.length}, im Topf: ${mini.pot}`),
                h('ol', { class: 'top-board' }, mini.categories[mini.index].answers.map((a, i) => h('li', { class: cls(a.shown && 'open') },
                    h('button', { type: 'button', disabled: a.shown, 'data-focus': `answer-${i}`, onclick: () => once('reveal', { answer: i }) },
                        h('strong', {}, a.text), h('span', {}, a.points === 1 ? '1 Punkt' : `${a.points} Punkte`))))),
                strikes(mini.strikes),
                teamScores(mini.teams, mini.scores, { turn: open ? mini.turn : null }),
                open && h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Anderes Team dranlassen:'),
                    mini.teams.map((t, i) => i !== mini.turn && button(t.name, () => once('turn', { team: i })))),
            ];
        },
    },

    SORTING: {
        controls: (mini, { once }) => [h('div', { class: 'row' },
            mini.phase === 'play' && button(`Falsch: ${mini.sides[mini.turn].name} verliert ein Leben`, () => once('wrong'), 'danger'),
            undoButton(mini, once),
            mini.phase === 'play' && button('Spiel beenden', () => once('finish')))],
        board(mini, { once }) {
            if (mini.phase === 'end') return [h('h2', {}, 'Endstand'), resultList(mini.standings), h('ol', { class: 'line' }, mini.line.map((l) => h('li', { class: l.given && 'given' }, l.text)))];
            return [
                h('p', { class: 'turn-banner' }, `${mini.sides[mini.turn].name} ist dran`),
                h('p', { class: 'muted' }, 'Zieh den genannten Begriff an seinen Platz. Oder tipp ihn an und dann auf die Lücke. Damit gilt er als richtig.'),
                sortingBoard(mini, once),
                sideList(mini, (s, i) => h('div', { class: 'row' },
                    h('button', { type: 'button', class: 'btn icon', disabled: s.lives <= 0, 'aria-label': `${s.name} ein Leben abziehen`, onclick: () => once('lives', { side: i, amount: -1 }) }, '−'),
                    h('button', { type: 'button', class: 'btn icon', disabled: s.lives >= mini.maxLives, 'aria-label': `${s.name} ein Leben geben`, onclick: () => once('lives', { side: i, amount: 1 }) }, '+'),
                    h('button', { type: 'button', class: 'btn', disabled: i === mini.turn || s.lives <= 0, onclick: () => once('turn', { side: i }) }, 'Dranlassen'))),
            ];
        },
    },

    FINALE: { controls: finaleControls, board: finaleBoard },
};

function sortingBoard(mini, once) {
    let picked = null;
    const pool = h('ul', { class: 'pool' });
    const line = h('ol', { class: 'line gaps' });
    const place = (index) => { if (picked) once('place', { item: picked, index }); };
    const pick = (text) => {
        picked = text;
        line.classList.toggle('ready', Boolean(text));
        for (const b of pool.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.textContent === text));
    };
    const gaps = Array.from({ length: mini.line.length + 1 }, (_, i) => h('li', { class: 'gap' },
        h('button', { type: 'button', 'aria-label': i === 0 ? 'Ganz an den Anfang' : `Hinter ${mini.line[i - 1].text}`, onclick: () => place(i) }, '+')));
    line.append(gaps[0], ...mini.line.flatMap((l, i) => [h('li', { class: l.given && 'given', 'data-index': i }, l.text), gaps[i + 1]]));

    /** Die Lücke, die dem Mauszeiger am nächsten ist. */
    const nearest = (e) => gaps.map((g, i) => {
        const r = g.getBoundingClientRect();
        // Erst zählt die richtige Zeile, dann der Abstand darin.
        const dy = Math.max(r.top - e.clientY, e.clientY - r.bottom, 0);
        return [dy * 1000 + Math.abs(e.clientX - (r.left + r.width / 2)), i];
    }).sort((a, b) => a[0] - b[0])[0][1];
    const mark = (index) => gaps.forEach((g, i) => g.classList.toggle('over', i === index));
    line.addEventListener('dragover', (e) => { if (!picked) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; mark(nearest(e)); });
    line.addEventListener('dragleave', (e) => { if (!line.contains(e.relatedTarget)) mark(null); });
    line.addEventListener('drop', (e) => { e.preventDefault(); mark(null); place(nearest(e)); });

    pool.append(...mini.pool.map((text) => h('li', {}, h('button', {
        type: 'button', draggable: 'true', 'aria-pressed': 'false', onclick: () => pick(picked === text ? null : text),
        ondragstart: (e) => { e.dataTransfer.setData('text/plain', text); e.dataTransfer.effectAllowed = 'move'; pick(text); },
        ondragend: () => { mark(null); pick(null); },
    }, text))));
    return h('div', { class: 'stack' }, line, h('h2', {}, `Noch ${mini.pool.length} einzuordnen`), pool);
}

// --- Finale ------------------------------------------------------------------

const typed = new Map(); // noch nicht gesendete Antworten: "frage-spieler" -> { timer, send }

/** Schickt alles Getippte sofort, bevor sich die Ansicht ändert. */
const flush = () => Promise.all([...typed.values()].map(({ timer, send }) => { clearTimeout(timer); return send(); }));

function finaleControls(mini, { act }) {
    const [a, b] = mini.participants;
    return [h('div', { class: 'row', role: 'group', 'aria-label': 'Abschnitt' }, [['first', `1. ${a} spielt`], ['second', `2. ${b} spielt`], ['resolve', '3. Auflösung']].map(([phase, label]) => h('button', {
        type: 'button', class: cls('btn', mini.phase === phase && 'primary'), 'aria-pressed': String(mini.phase === phase), 'data-focus': phase,
        onclick: async () => { await flush(); act('phase', { phase }); },
    }, label)))];
}

function finaleBoard(mini, { act }) {
    const [a, b] = mini.participants;
    const resolving = mini.phase === 'resolve';
    const now = { first: 0, second: 1 }[mini.phase];

    const answerCell = (q, i, p) => {
        if (resolving) {
            return h('button', {
                type: 'button', class: cls('reveal', q.revealed[p] && 'shown'), 'aria-pressed': String(q.revealed[p]), 'data-focus': `a-${i}-${p}`,
                onclick: () => act('show', { question: i, player: p, shown: !q.revealed[p] }),
            }, q.answers[p] || 'Keine Antwort');
        }
        const input = h('input', { maxlength: 200, autocomplete: 'off', 'aria-label': `Antwort von ${mini.participants[p]} auf Frage ${i + 1}`, value: q.answers[p], disabled: p !== now });
        input.addEventListener('input', () => {
            const key = `${i}-${p}`;
            clearTimeout(typed.get(key)?.timer);
            const send = () => { typed.delete(key); return act('write', { question: i, player: p, text: input.value }); };
            typed.set(key, { send, timer: setTimeout(send, 300) });
        });
        // Mit Enter direkt zur nächsten Frage
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.closest('tr').nextElementSibling?.querySelector('input:not(:disabled)')?.focus(); });
        return input;
    };

    return [
        h('p', { class: 'muted' }, resolving ? 'Klick auf eine Frage oder Antwort, um sie allen zu zeigen. Noch ein Klick verbirgt sie wieder.'
            : `Alle sehen: „Das Finale läuft gerade, ${mini.participants[now]} ist an der Reihe“. Fragen und Antworten siehst nur du.`),
        resolving && h('div', { class: 'scoreboard' }, h('strong', {}, a), h('span', {}, `${mini.score[0]} : ${mini.score[1]}`), h('strong', {}, b)),
        h('div', { class: 'table-scroll' }, h('table', { class: 'finale' },
            h('thead', {}, h('tr', {}, ['Frage', a, b, `${a} richtig`, `${b} richtig`].map((t) => h('th', { scope: 'col' }, t)))),
            h('tbody', {}, mini.questions.map((q, i) => h('tr', {},
                h('td', {}, resolving ? h('button', {
                    type: 'button', class: cls('reveal', q.shown && 'shown'), 'aria-pressed': String(q.shown), 'data-focus': `q-${i}`, onclick: () => act('show', { question: i, shown: !q.shown }),
                }, `${i + 1}. ${q.text}`) : `${i + 1}. ${q.text}`),
                [0, 1].map((p) => h('td', {}, answerCell(q, i, p))),
                [0, 1].map((p) => h('td', { class: 'check' }, tick(q.right[p], h('span', { class: 'sr-only' }, `${mini.participants[p]}, Frage ${i + 1} richtig`),
                    () => act('mark', { question: i, player: p, correct: !q.right[p] }), { focus: `m-${i}-${p}`, disabled: !resolving })))))))),
    ];
}

/** Zeichnet das laufende Minispiel. send(daten) schickt eine Aktion an den Server. */
export function renderMini(controls, board, round, send) {
    const { mini, type } = round;
    controls.hidden = !mini;
    board.hidden = !mini;
    if (!mini) {
        update(controls, null, () => null);
        update(board, null, () => null);
        return;
    }
    const act = (action, data = {}) => send({ action, ...data });
    const once = (action, data = {}) => send({ action, rev: mini.rev, ...data });
    const panel = panels[type];
    // Eingabefelder dürfen nicht neu gebaut werden, nur weil eine Antwort eintrifft oder gespeichert wurde.
    const typing = type === 'FINALE' && mini.phase !== 'resolve';
    const controlKey = mini.steps ? [mini.phase, mini.steps.length, mini.steps.at(-1)?.shown] : [mini.phase, type !== 'FINALE' && mini.rev];
    update(controls, [round.id, mini.participants, controlKey], () => panel.controls(mini, { act, once }));
    update(board, [round.id, typing ? [mini.phase, mini.participants, mini.questions.map((q) => q.text)] : mini], () => panel.board(mini, { act, once }));
}
