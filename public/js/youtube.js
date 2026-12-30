import { h } from './common.js';

const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;
const ENDED = 0;

let api = null;

function loadApi() {
    api ??= new Promise((resolve, reject) => {
        window.onYouTubeIframeAPIReady = () => resolve(window.YT);
        document.head.append(h('script', {
            src: 'https://www.youtube.com/iframe_api', onerror: () => { api = null; reject(new Error('YouTube ist nicht erreichbar.')); },
        }));
    });
    return api;
}

/** Baut den Player in el auf. Liefert Zugriff erst, wenn er bereit ist, und nichts mehr nach destroy(). */
function createPlayer(el, { videoId, vars, onReady, onState, onError }) {
    let player = null;
    let gone = false;
    loadApi().then((YT) => {
        if (gone) return;
        const target = h('div');
        el.replaceChildren(target);
        const created = new YT.Player(target, {
            videoId,
            host: 'https://www.youtube-nocookie.com',
            width: '100%',
            height: '100%',
            playerVars: { playsinline: 1, rel: 0, origin: window.location.origin, ...vars },
            events: {
                onReady: () => { if (!gone) { player = created; onReady?.(player); } },
                onStateChange: () => { if (!gone && player) onState?.(); },
                onError: ({ data }) => { if (!gone) onError([101, 150].includes(data) ? 'Dieses Video darf nur auf YouTube selbst laufen.' : 'Das Video lässt sich nicht abspielen.'); },
            },
        });
    }).catch((e) => { if (!gone) onError(e.message); });
    return {
        get: () => player,
        destroy() { gone = true; player?.destroy(); player = null; el.replaceChildren(); },
    };
}

const position = (cue) => cue.position + (cue.playing ? (performance.now() - cue.at) / 1000 : 0);

let volume = 100; // gilt für alle weiteren Videos

/** Spieleransicht: ohne Bedienung, folgt dem Gamemaster. */
export function followVideo(videoId) {
    let cue = null;
    let stuck = 0;
    const frame = h('div', { class: 'video', inert: true });
    const status = h('span', { role: 'status' });
    const slider = h('input', { type: 'range', min: 0, max: 100, step: 5, value: volume });
    const full = document.fullscreenEnabled && h('button', { type: 'button', class: 'btn', onclick: () => frame.requestFullscreen() }, 'Vollbild');
    const el = h('div', { class: 'stack video-area' }, frame,
        h('div', { class: 'audio-bar' }, status, full, h('label', {}, 'Lautstärke ', slider)));

    const say = (text) => { if (status.textContent !== text) status.textContent = text; };
    slider.addEventListener('input', () => { volume = Number(slider.value); player.get()?.setVolume(volume); });

    /** Gleicht den Player mit dem Gamemaster ab. tolerance: erlaubte Abweichung in Sekunden. */
    function sync(tolerance = 2) {
        const p = player.get();
        if (!p || !cue) return;
        const state = p.getPlayerState();
        const wanted = position(cue);
        const over = p.getDuration() > 0 && wanted >= p.getDuration() - 0.5;
        const off = Math.abs(p.getCurrentTime() - wanted) > tolerance;
        if (cue.playing && !over) {
            if (![PLAYING, BUFFERING].includes(state)) p.playVideo();
            if (state === PLAYING && off) p.seekTo(wanted, true);
            if (state === PLAYING) stuck = 0;
        } else {
            if ([PLAYING, BUFFERING].includes(state) && !over) p.pauseVideo();
            // Vor dem ersten Abspielen würde Springen das Video starten.
            if (state === PAUSED && off) p.seekTo(wanted, true);
            stuck = 0;
        }
        // Startet es nicht, blockiert der Browser oder es läuft Werbung: Dann darf man ausnahmsweise tippen.
        const blocked = stuck >= 3;
        frame.toggleAttribute('inert', !blocked);
        say(blocked ? 'Startet es nicht? Dann tippe auf das Video.' : over ? 'Das Video ist zu Ende' : cue.playing ? 'Der Gamemaster steuert das Video' : 'Das Video ist pausiert');
    }

    const player = createPlayer(frame, {
        videoId,
        vars: { controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3 },
        onReady: (p) => { p.setVolume(volume); sync(0.5); },
        onState: () => sync(),
        onError: (text) => { cue = null; say(text); },
    });
    const ticker = setInterval(() => { if (player.get() && cue?.playing) stuck++; sync(); }, 1000);

    return {
        el,
        apply(next, tolerance) {
            if (!next) return;
            cue = { ...next, at: performance.now() };
            sync(tolerance);
        },
        destroy() { clearInterval(ticker); player.destroy(); },
    };
}

/** Gamemaster-Ansicht: normaler Player, jede Bedienung geht über send({ playing, position }) an alle. */
export function leadVideo(el, { videoId, cue, send, onError }) {
    let last = null;
    let pausedAt = null;
    let away = false; // Tab im Hintergrund, bis das Video danach wieder läuft

    function report() {
        const p = player.get();
        // Im Hintergrund halten manche Browser das Video an. Das ist kein Pausieren durch den Gamemaster.
        if (!p || document.hidden) return;
        const state = p.getPlayerState();
        if (![PLAYING, PAUSED, ENDED].includes(state)) return;
        if (state !== PAUSED) { pausedAt = null; away = false; }
        if (away) return;
        if (state === PAUSED && last?.playing) {
            // Der Browser kann schon kurz vor dem Tabwechsel anhalten, deshalb einen Moment abwarten.
            pausedAt ??= performance.now();
            if (performance.now() - pausedAt < 400) { setTimeout(report, 420); return; }
        }
        const now = { playing: state === PLAYING, position: p.getCurrentTime() };
        if (last && last.playing === now.playing && Math.abs(position(last) - now.position) < 1) return;
        last = { ...now, at: performance.now() };
        send(now);
    }

    function onVisibility() {
        if (document.hidden) {
            pausedAt = null;
            away = Boolean(last?.playing);
            return;
        }
        const p = player.get();
        if (!p || !away || [PLAYING, ENDED].includes(p.getPlayerState())) return;
        // Bei den Kandidaten lief es weiter, also dort wieder einsteigen.
        p.seekTo(position(last), true);
        p.playVideo();
    }
    document.addEventListener('visibilitychange', onVisibility);

    const player = createPlayer(el, {
        videoId,
        vars: { autoplay: cue?.playing ? 1 : 0, start: Math.floor(cue?.position ?? 0) },
        onState: report,
        onError,
    });
    // Springen löst bei YouTube nicht immer ein Ereignis aus.
    const ticker = setInterval(report, 500);
    return {
        pause: () => player.get()?.pauseVideo(),
        resend() { if (last) send({ playing: last.playing, position: position(last) }); },
        destroy() {
            clearInterval(ticker);
            document.removeEventListener('visibilitychange', onVisibility);
            player.destroy();
        },
    };
}
