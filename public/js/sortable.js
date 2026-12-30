import { h, cls } from './common.js';

/**
 * Feste Plätze mit verschiebbaren Karten, per Ziehen oder über die Pfeile.
 * labels: Beschriftung der Plätze, items: Inhalt der Karten.
 * swap: Karten tauschen den Platz (Zuordnen), statt sich einzusortieren (Reihenfolge).
 */
export function sortable({ labels, items, swap = false }) {
    const order = [...items];
    const list = h('ol', { class: cls('sortable', swap && 'pairs') });

    function move(from, to) {
        if (swap) [order[from], order[to]] = [order[to], order[from]];
        else order.splice(to, 0, ...order.splice(from, 1));
        draw();
    }

    function step(from, dir) {
        move(from, from + dir);
        const row = list.children[from + dir];
        (row.querySelector(`[data-dir="${dir}"]:not(:disabled)`) || row.querySelector('button:not(:disabled)')).focus();
    }

    const arrow = (item, i, dir) => h('button', {
        type: 'button', class: 'btn icon', 'data-dir': dir, 'aria-label': `${item} nach ${dir < 0 ? 'oben' : 'unten'}`,
        disabled: !order[i + dir], onclick: () => step(i, dir),
    }, dir < 0 ? '↑' : '↓');

    function draw() {
        list.classList.remove('active');
        list.replaceChildren(...order.map((item, i) => h('li', {},
            h('span', { class: 'slot' }, labels[i]),
            h('div', { class: 'card' }, h('span', { class: 'grip', 'aria-hidden': 'true' }), h('span', {}, item), arrow(item, i, -1), arrow(item, i, 1)))));
    }

    list.addEventListener('pointerdown', (event) => {
        const card = event.target.closest('.card');
        if (!card || event.button !== 0 || event.target.closest('button')) return;
        // Mit dem Finger nur am Griff, damit sich die Seite weiter scrollen lässt.
        if (event.pointerType !== 'mouse' && !event.target.closest('.grip')) return;
        event.preventDefault();

        const cards = [...list.querySelectorAll('.card')];
        const from = cards.indexOf(card);
        const rects = cards.map((c) => c.getBoundingClientRect());
        const tops = rects.map((r) => r.top + window.scrollY);
        const centers = rects.map((r, i) => tops[i] + r.height / 2);
        const startY = event.clientY + window.scrollY;
        let pointerY = event.clientY;
        let to = from;
        let frame = 0;

        const place = () => {
            if (!card.isConnected) return;
            if (pointerY < 50) window.scrollBy(0, -8);
            else if (pointerY > window.innerHeight - 50) window.scrollBy(0, 8);
            const shift = Math.min(tops.at(-1) - tops[from], Math.max(tops[0] - tops[from], pointerY + window.scrollY - startY));
            const distance = (i) => Math.abs(centers[i] - centers[from] - shift);
            to = centers.reduce((best, _, i) => (distance(i) < distance(best) ? i : best), from);
            cards.forEach((c, i) => {
                let slot = i;
                if (i === from) { c.style.transform = `translateY(${shift}px)`; return; }
                if (swap) { if (i === to) slot = from; } else if (i > from && i <= to) slot = i - 1;
                else if (i < from && i >= to) slot = i + 1;
                c.style.transform = slot === i ? '' : `translateY(${tops[slot] - tops[i]}px)`;
            });
            frame = requestAnimationFrame(place);
        };
        const track = (e) => { pointerY = e.clientY; };
        const finish = (e) => {
            cancelAnimationFrame(frame);
            card.removeEventListener('pointermove', track);
            card.removeEventListener('pointerup', finish);
            card.removeEventListener('pointercancel', finish);
            if (!card.isConnected) return;
            if (e.type === 'pointerup' && to !== from) move(from, to);
            else draw();
        };
        card.setPointerCapture(event.pointerId);
        card.addEventListener('pointermove', track);
        card.addEventListener('pointerup', finish);
        card.addEventListener('pointercancel', finish);
        card.classList.add('dragging');
        list.classList.add('active');
        place();
    });

    draw();
    return { el: list, value: () => [...order] };
}
