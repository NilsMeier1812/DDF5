import { h, cls, button, toast } from '../common.js';
import { rowList, removeRow, textInput, labelled } from '../fields.js';
import { sortable } from '../sortable.js';

/**
 * Formulare zum Anlegen der Minispiele. Jedes bekommt die Namen der lebenden Kandidaten und den letzten
 * Entwurf und liefert { el, read }. read() ist zugleich das Format des Entwurfs.
 */

const lines = (text) => text.split('\n').map((t) => t.trim()).filter(Boolean);

/** Ein Textfeld mit einem Eintrag pro Zeile und mitlaufender Anzahl. */
function lineField(label, hint, value, one, many) {
    const count = h('span', { class: 'muted' });
    const area = h('textarea', { rows: 6, value: (value || []).join('\n') });
    const show = () => { const n = lines(area.value).length; count.textContent = n === 1 ? `1 ${one}` : `${n} ${many}`; };
    area.addEventListener('input', show);
    show();
    return { el: h('label', { class: 'field' }, label, h('span', { class: 'muted' }, hint), area, count), read: () => lines(area.value) };
}

function teamPicker(names, draft) {
    const max = Math.max(2, Math.min(names.length, 12));
    const teamOf = new Map();
    (draft || []).forEach((t, i) => t.players.forEach((n) => teamOf.set(n, i)));
    const amount = h('select', {}, Array.from({ length: max - 1 }, (_, i) => h('option', { value: i + 2 }, `${i + 2} Teams`)));
    amount.value = Math.min(max, draft?.length || 2);
    const rows = h('div', { class: 'team-rows' });

    const deal = (order) => { teamOf.clear(); order.forEach((n, i) => teamOf.set(n, i % Number(amount.value))); };
    const draw = () => {
        const n = Number(amount.value);
        rows.replaceChildren(...names.map((name) => h('div', { class: 'team-row', role: 'group', 'aria-label': `Team von ${name}` },
            h('strong', {}, name),
            h('div', { class: 'team-choice' }, Array.from({ length: n }, (_, i) => h('button', {
                type: 'button', class: 'btn', 'aria-pressed': String(teamOf.get(name) === i), 'aria-label': `Team ${i + 1}`,
                onclick: () => { teamOf.set(name, i); draw(); },
            }, String(i + 1)))))));
    };
    if (names.some((n) => !(teamOf.get(n) < Number(amount.value)))) deal(names);
    amount.addEventListener('change', () => { deal(names); draw(); });
    draw();
    return {
        el: h('fieldset', {}, h('legend', {}, 'Teams'),
            h('div', { class: 'row' }, h('div', { class: 'team-amount' }, amount),
                button('Zufällig verteilen', () => { deal(names.map((n) => [Math.random(), n]).sort((a, b) => a[0] - b[0]).map(([, n]) => n)); draw(); })),
            h('p', { class: 'muted' }, 'Wähle für jeden Kandidaten die Nummer seines Teams.'), rows),
        read: () => Array.from({ length: Number(amount.value) }, (_, i) => ({ players: names.filter((n) => teamOf.get(n) === i) })),
    };
}

/** rowList mit Startwerten. */
function textRows(legend, values, count, addLabel, label, max) {
    const el = rowList(legend, Math.max(count, values?.length || 0), (list) => {
        const row = h('div', { class: 'option-row numbered' }, textInput(label, { maxlength: 500 }), removeRow(() => row, list, 1));
        return row;
    }, addLabel, max);
    const inputs = () => [...el.querySelectorAll('input')];
    inputs().forEach((input, i) => { input.value = values?.[i] ?? ''; });
    return { el, read: () => inputs().map((i) => i.value.trim()).filter(Boolean) };
}

function categoryList(draft) {
    const list = h('div', { class: 'option-list categories' });
    const add = (data, open) => {
        const title = textInput('Kategorie', { value: data?.title ?? '' });
        const summary = h('summary');
        const name = () => { summary.textContent = title.value.trim() || 'Neue Kategorie'; };
        title.addEventListener('input', name);
        name();
        const box = h('details', { open }, summary, h('div', { class: 'stack' }, title,
            h('div', { class: 'option-list' }, Array.from({ length: 5 }, (_, i) => h('div', { class: 'option-row numbered points', 'data-answer': true },
                textInput(`Antwort ${i + 1}`, { value: data?.answers?.[i]?.text ?? '' }),
                h('input', {
                    type: 'number', min: 0, max: 1000, inputmode: 'numeric', placeholder: 'Punkte', 'aria-label': `Punkte für Antwort ${i + 1}`, value: data?.answers?.[i]?.points ?? '',
                })))),
            h('div', {}, button('Kategorie löschen', () => (list.children.length > 1 ? box.remove() : toast('Mindestens eine Kategorie ist nötig.', { bad: true }))))));
        list.append(box);
        return title;
    };
    const given = draft?.length ? draft : Array(5).fill(null);
    given.forEach((c, i) => add(c, i === 0));
    return {
        el: h('fieldset', {}, h('legend', {}, 'Kategorien mit den fünf häufigsten Antworten'), list,
            h('div', {}, button('Kategorie hinzufügen', () => {
                if (list.children.length >= 20) toast('Mehr als 20 Kategorien gehen nicht.', { bad: true });
                else add(null, true).focus();
            }))),
        read: () => [...list.children].map((box) => ({
            title: box.querySelector('input').value.trim(),
            answers: [...box.querySelectorAll('[data-answer]')].map((row) => ({
                text: row.children[0].value.trim(), points: row.children[1].value,
            })),
        })),
    };
}

export const miniForms = {
    ASSOCIATION(names, draft) {
        const teams = teamPicker(names, draft.teams);
        const prompts = lineField('Kategorien (optional)', 'Eine pro Zeile, am besten 10 bis 20. Du kannst sie auch erst im Spiel eintippen.', draft.prompts, 'Kategorie', 'Kategorien');
        return { el: [teams.el, prompts.el], read: () => ({ teams: teams.read(), prompts: prompts.read() }) };
    },

    WHO_WOULD(names, draft) {
        const prompts = lineField('Aussagen (optional)', 'Eine pro Zeile, am besten 5 bis 10. Du kannst sie auch erst im Spiel eintippen.', draft.prompts, 'Aussage', 'Aussagen');
        return { el: [prompts.el], read: () => ({ prompts: prompts.read() }) };
    },

    TOP_ANSWERS(names, draft) {
        const teams = teamPicker(names, draft.teams);
        const categories = categoryList(draft.categories);
        return { el: [teams.el, categories.el], read: () => ({ teams: teams.read(), categories: categories.read() }) };
    },

    SORTING(names, draft) {
        const question = h('input', { maxlength: 500, autocomplete: 'off', placeholder: 'Ordne diese Menschen nach ihrem Geburtsdatum ein', value: draft.question ?? '' });
        const given = h('input', { maxlength: 200, autocomplete: 'off', placeholder: 'Jesus Christus', value: draft.given ?? '' });
        const items = lineField('Begriffe zum Einordnen', 'Einer pro Zeile, am besten 10 bis 20. Die Reihenfolge ist egal, alle Spieler sehen sie so.', draft.items, 'Begriff', 'Begriffe');
        const lives = h('input', { type: 'number', min: 1, max: 10, inputmode: 'numeric', value: draft.lives ?? 3 });
        const kept = (draft.order || []).filter((n) => names.includes(n));
        const order = sortable({ labels: names.map((_, i) => String(i + 1)), items: [...kept, ...names.filter((n) => !kept.includes(n))] });
        const teams = teamPicker(names, draft.allTeams);
        let inTeams = Boolean(draft.teams);
        const solo = h('fieldset', {}, h('legend', {}, 'Reihenfolge'), order.el);
        const mode = h('div', { class: 'row' });
        const draw = () => {
            solo.hidden = inTeams;
            teams.el.hidden = !inTeams;
            mode.replaceChildren(...[['Jeder für sich', false], ['In Teams', true]].map(([label, value]) => h('button', {
                type: 'button', class: cls('btn', inTeams === value && 'primary'), 'aria-pressed': String(inTeams === value), onclick: () => { inTeams = value; draw(); },
            }, label)));
        };
        draw();
        return {
            el: [h('label', { class: 'field' }, 'Fragestellung', question), h('label', { class: 'field' }, 'Vorgegebener Begriff', given), items.el,
                h('label', { class: 'field' }, 'Leben für dieses Spiel', lives), mode, solo, teams.el],
            read: () => ({
                question: question.value.trim(), given: given.value.trim(), items: items.read(), lives: lives.value, order: order.value(),
                allTeams: teams.read(), teams: inTeams ? teams.read() : null,
            }),
        };
    },

    FINALE(names, draft) {
        const pick = (i) => {
            const select = h('select', {}, names.map((n) => h('option', { value: n }, n)));
            select.value = names.includes(draft.finalists?.[i]) ? draft.finalists[i] : names[i] ?? '';
            return select;
        };
        const finalists = [pick(0), pick(1)];
        const questions = textRows('Fragen', draft.questions, 10, 'Frage hinzufügen', 'Frage', 20);
        return {
            el: [h('div', { class: 'offline-grid' }, ['Spielt zuerst', 'Spielt danach'].map((label, i) => h('label', { class: 'field' }, label, finalists[i]))), questions.el],
            read: () => ({ finalists: finalists.map((s) => s.value), questions: questions.read() }),
        };
    },
};
