import { h, cls, hearts } from '../common.js';

/** Bausteine, die Spieler und Gamemaster gleich sehen. */

export const teamScores = (teams, scores, { turn = null } = {}) => h('ul', { class: 'team-scores' }, teams.map((t, i) => h('li', { class: cls(turn === i && 'turn') },
    h('div', {}, h('strong', {}, t.name), h('small', {}, t.players.join(', '))), h('span', { class: 'score' }, String(scores[i])))));

export const strikes = (count, fresh = false) => h('p', { class: 'strikes', role: 'img', 'aria-label': `${count} von 3 Fehlern` },
    [0, 1, 2].map((i) => h('span', { class: cls(i < count && 'on', fresh && i === count - 1 && 'fresh') }, '✗')));

/** Wer ist dran oder wie ging die Kategorie aus? */
export function topStatus({ phase, teams, turn, winner, pot }) {
    if (phase === 'play') return `${teams[turn].name} ist dran`;
    if (phase === 'steal') return `${teams[turn].name} kann die Kategorie klauen`;
    if (phase === 'done') return `${teams[winner].name} bekommt ${pot === 1 ? '1 Punkt' : `${pot} Punkte`}`;
    return 'Endstand';
}

export const sideList = ({ sides, turn, phase, inTeams }, extra = () => null) => h('ul', { class: 'mini-sides' }, sides.map((s, i) => h('li', {
    class: cls(phase === 'play' && turn === i && 'turn', s.lives <= 0 && 'out'),
}, h('div', {}, h('strong', {}, s.name), inTeams && h('small', {}, s.players.join(', '))), hearts(s.lives), extra(s, i))));

/** Antworten eines Teams im Assoziationsspiel. */
export const teamAnswers = (team, answers) => h('ul', { class: 'team-answers' }, team.players.map((name) => h('li', {},
    h('span', { class: 'muted' }, name), h('strong', {}, Object.hasOwn(answers, name) ? answers[name] : 'Keine Antwort'))));
