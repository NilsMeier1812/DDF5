import { $, h, hearts, answerCards, solutionBoard, TYPE_LABELS } from './common.js';

const root = $('archive');

function question(q, index) {
    const entries = Object.entries(q.answers || {}).map(([name, answer]) => ({ name, answer }));
    return h('article', {},
        h('p', { class: 'muted' }, `Frage ${index + 1}: ${TYPE_LABELS[q.type] || 'Frage'}`),
        h('h3', {}, q.question || 'Frage ohne Text'),
        solutionBoard(q.correctAnswer, q.type),
        answerCards(entries, { type: q.type, solution: q.correctAnswer, heading: 'h4' }));
}

function round(r) {
    const standings = Object.entries(r.playerLives).sort((a, b) => b[1] - a[1]);
    return h('section', { class: 'round', id: `runde-${r.roundId}` },
        h('header', {},
            h('h2', {}, `Runde ${r.roundId}`),
            h('ul', { class: 'standings', 'aria-label': 'Leben am Ende der Runde' }, standings.map(([name, lives]) => (
                h('li', {}, h('span', { class: lives <= 0 && 'out' }, name), hearts(lives)))))),
        r.questions.length ? r.questions.map(question) : h('p', { class: 'muted' }, 'In dieser Runde gab es keine Fragen.'));
}

async function load() {
    const res = await fetch('/api/archive');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    const date = data.date && new Date(data.date).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
    root.replaceChildren(
        h('header', { class: 'stack' },
            h('a', { href: '/', class: 'home' }, h('img', { class: 'logo', src: '/logo.webp', width: 760, height: 624, alt: 'Der Dümmste fliegt, zur Startseite' })),
            h('h1', {}, date ? `Spiel vom ${date}` : 'Gespeichertes Spiel'),
            h('p', { class: 'muted' }, `${data.playerCount} Kandidaten, ${data.rounds.length} Runden`),
            data.rounds.length > 1 && h('nav', { 'aria-label': 'Runden' }, data.rounds.map((r) => (
                h('a', { class: 'btn', href: `#runde-${r.roundId}` }, `Runde ${r.roundId}`))))),
        ...data.rounds.map(round),
        data.rounds.length ? '' : h('p', {}, 'Zu diesem Spiel sind keine Runden gespeichert.'));
}

load().catch((e) => {
    root.replaceChildren(
        h('h1', {}, 'Das Archiv lässt sich nicht laden'),
        h('p', {}, e.message || 'Lade die Seite neu, um es noch einmal zu versuchen.'),
        h('p', {}, h('a', { href: '/' }, 'Zur Startseite')));
});
