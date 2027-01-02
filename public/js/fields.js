import { h, button, toast } from './common.js';

/** Bausteine für die Formulare des Gamemasters. */
export const removeRow = (row, list, min) => h('button', {
    type: 'button', class: 'btn icon', 'aria-label': 'Eintrag entfernen',
    onclick: () => (list.children.length > min ? row().remove() : toast(`Mindestens ${min} Einträge sind nötig.`, { bad: true })),
}, '×');

export function rowList(legend, count, buildRow, addLabel, max = 12) {
    const list = h('div', { class: 'option-list' });
    const add = () => { const row = buildRow(list); list.append(row); return row; };
    for (let i = 0; i < count; i++) add();
    const addMore = () => {
        if (list.children.length >= max) toast(`Mehr als ${max} Einträge gehen nicht.`, { bad: true });
        else add().querySelector('input').focus();
    };
    list.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input:not([type=checkbox])')) addMore(); });
    return h('fieldset', {}, h('legend', {}, legend), list, h('div', {}, button(addLabel, addMore)));
}

export const textInput = (label, props = {}) => h('input', { 'aria-label': label, placeholder: label, maxlength: 200, autocomplete: 'off', ...props });
export const labelled = (label, props) => h('label', { class: 'field' }, label, h('input', { autocomplete: 'off', ...props }));
