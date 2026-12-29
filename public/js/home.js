import { $ } from './common.js';

$('join').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('name').value.trim();
    if (name) window.location.href = `/p/${encodeURIComponent(name)}`;
});
