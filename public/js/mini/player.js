import { h, cls, toast, resultList } from '../common.js';
import { teamScores, strikes, topStatus, sideList, teamAnswers } from './parts.js';

/** Spieleransicht der Minispiele. */

const names = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} und ${list.at(-1)}`);

function teamLine(teams, me) {
    const team = teams.find((t) => t.players.includes(me));
    if (!team) return null;
    const mates = team.players.filter((n) => n !== me);
    return h('p', { class: 'hint' }, mates.length ? `Du bist in ${team.name} mit ${names(mates)}.` : `Du bist in ${team.name}.`);
}

/** Eingaben: bekommen den Zustand, send(antwort) und submitButton(onclick). */
export const miniInputs = {
    ASSOCIATION({ round, you }, send, submitButton) {
        const field = h('input', { class: 'word', 'aria-label': 'Deine Antwort', placeholder: 'Deine Antwort', maxlength: 60, autocomplete: 'off', value: you.answer ?? '' });
        const submit = () => (field.value.trim() ? send(field.value) : field.focus());
        field.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
        return [teamLine(round.mini.teams, you.name), field, submitButton(submit)];
    },

    WHO_WOULD({ round, you }, send, submitButton) {
        const max = round.mini.participants.length;
        let yes = you.answer?.yes ?? null;
        const choices = h('div', { class: 'choices yes-no' });
        const draw = () => choices.replaceChildren(...[['Ja', true], ['Nein', false]].map(([label, value]) => h('button', {
            type: 'button', class: 'choice', 'aria-pressed': String(yes === value), onclick: () => { yes = value; draw(); },
        }, label)));
        draw();
        const number = h('input', { type: 'number', min: 0, max, step: 1, inputmode: 'numeric', placeholder: '?', value: you.answer?.guess ?? '' });
        number.addEventListener('beforeinput', (e) => { if (e.data && /\D/.test(e.data)) e.preventDefault(); });
        const submit = () => {
            if (yes === null) toast('Wähle zuerst Ja oder Nein.', { bad: true });
            else if (number.value === '' || Number(number.value) > max) {
                number.focus();
                toast(`Gib eine Zahl von 0 bis ${max} ein.`, { bad: true });
            } else send({ yes, guess: Number(number.value) });
        };
        number.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
        return [
            choices,
            h('label', { class: 'estimate' }, h('span', { class: 'hint' }, `Wie viele von euch ${max} sagen Ja? Du zählst mit.`), number),
            submitButton(submit),
        ];
    },
};

// Merkt sich, was schon zu sehen war, damit nur Neues kurz aufleuchtet.
let seen = { id: null, keys: new Set() };
function isFresh(id, key) {
    if (seen.id !== id) seen = { id, keys: new Set() };
    if (seen.keys.has(key)) return false;
    seen.keys.add(key);
    return true;
}

export const miniViews = {
    ASSOCIATION({ round, you }) {
        const { mini } = round;
        if (mini.phase === 'results') {
            return [
                teamScores(mini.teams, mini.scores),
                !mini.steps.length && h('p', { class: 'hint' }, 'Gleich werden die Antworten aufgedeckt.'),
                [...mini.steps].reverse().map((s) => h('section', { class: 'mini-step' }, h('h2', {}, s.prompt),
                    h('div', { class: 'answers' }, mini.teams.map((t, i) => {
                        const right = s.right.includes(i);
                        return h('div', { class: cls('answer', right && 'good') }, h('h3', {}, t.name, right && h('span', { class: 'sign yes', role: 'img', 'aria-label': 'richtig' }, '✓')), teamAnswers(t, s.answers));
                    })))),
            ];
        }
        return [
            teamLine(mini.teams, you.name),
            h('p', { class: 'hint' }, mini.number ? 'Die nächste Kategorie kommt gleich.' : 'Gleich kommt die erste Kategorie. Schreib auf, was deinem Team wohl auch einfällt. Keine Absprachen!'),
        ];
    },

    WHO_WOULD({ round }) {
        const { phase, outcome, standings, number } = round.mini;
        if (phase === 'results') return [h('h2', { class: 'mini-title' }, 'Endstand'), resultList(standings)];
        if (!outcome) return h('p', { class: 'hint' }, number ? 'Die Auflösung kommt gleich.' : 'Gleich kommt die erste Aussage. Sag, ob sie auf dich zutrifft, und schätze, wie viele Ja sagen.');
        return [
            h('div', { class: 'solution' }, h('p', {}, 'So oft wurde Ja gesagt'), h('strong', {}, String(outcome.yes))),
            h('div', { class: 'answers' }, outcome.rows.map((r) => h('div', { class: cls('answer', r.points === 3 && 'good') },
                h('h3', {}, r.name), h('p', {}, `Getippt: ${r.guess}`), h('p', { class: 'verdict' }, r.points === 1 ? '1 Punkt' : `${r.points} Punkte`)))),
        ];
    },

    TOP_ANSWERS({ round }) {
        const { mini } = round;
        if (mini.phase === 'end') return [h('h2', { class: 'mini-title' }, 'Endstand'), resultList(mini.standings)];
        const key = (k) => `${mini.number}-${k}`;
        // Beim Zurücknehmen soll ein Fehler später wieder aufleuchten können.
        for (let i = mini.strikes + 1; i <= 3; i++) seen.keys.delete(key(`x${i}`));
        mini.answers.forEach((a, i) => { if (!a) seen.keys.delete(key(i)); });
        return [
            h('p', { class: cls('turn-banner', mini.phase) }, topStatus(mini)),
            h('ol', { class: 'top-board' }, mini.answers.map((a, i) => h('li', { class: cls(a && 'open', a && isFresh(round.id, key(i)) && 'fresh') },
                a ? [h('strong', {}, a.text), h('span', {}, a.points === 1 ? '1 Punkt' : `${a.points} Punkte`)] : h('span', { class: 'blank', 'aria-label': 'verdeckt' }, String(i + 1))))),
            strikes(mini.strikes, mini.strikes > 0 && isFresh(round.id, key(`x${mini.strikes}`))),
            teamScores(mini.teams, mini.scores, { turn: mini.phase === 'done' ? null : mini.turn }),
        ];
    },

    SORTING({ round }) {
        const { mini } = round;
        const over = mini.phase === 'end';
        return [
            over ? [h('h2', { class: 'mini-title' }, 'Endstand'), resultList(mini.standings)]
                : h('p', { class: 'turn-banner' }, `${mini.sides[mini.turn].name} ist dran`),
            h('ol', { class: 'line' }, mini.line.map((l) => h('li', { class: cls(l.given && 'given', isFresh(round.id, l.text) && mini.line.length > 1 && 'fresh') }, l.text))),
            mini.pool.length > 0 && h('section', { class: 'stack' }, h('h2', { class: 'mini-title' }, over ? 'Nicht eingeordnet' : `Noch ${mini.pool.length} einzuordnen`),
                h('ul', { class: 'pool' }, mini.pool.map((t) => h('li', {}, t)))),
            !over && sideList(mini),
        ];
    },

    FINALE({ round }) {
        const { participants: [a, b], current, score, questions, latest } = round.mini;
        if (current) {
            return h('div', { class: 'final-wait' }, h('p', {}, 'Das Finale läuft gerade'), h('h2', {}, `${current} ist an der Reihe`));
        }
        const cell = (q, p, name) => {
            const answer = q.answers[p];
            return h('div', { class: cls('final-answer', answer?.right && 'good', answer && isFresh(round.id, `${q.number}-${p}`) && 'fresh') }, h('small', {}, name),
                answer ? h('strong', {}, answer.text || 'Keine Antwort', answer.right && h('span', { class: 'sign yes', role: 'img', 'aria-label': 'richtig' }, '✓')) : h('strong', { class: 'muted', 'aria-label': 'verdeckt' }, '…'));
        };
        return [
            h('div', { class: 'scoreboard', role: 'img', 'aria-label': `${a} ${score[0]} zu ${score[1]} ${b}` },
                h('strong', {}, a), h('span', {}, `${score[0]} : ${score[1]}`), h('strong', {}, b)),
            !questions.length && h('p', { class: 'hint' }, 'Gleich beginnt die Auflösung.'),
            // Die zuletzt aufgedeckte Frage steht oben, damit niemand scrollen muss.
            [...questions].sort((x, y) => (y.number - 1 === latest) - (x.number - 1 === latest) || y.number - x.number)
                .map((q) => h('section', { class: cls('final-row', q.number - 1 === latest && 'latest') },
                    h('h2', {}, `${q.number}. ${q.text}`), h('div', { class: 'final-pair' }, cell(q, 0, a), cell(q, 1, b)))),
        ];
    },
};
