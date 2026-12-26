import { configRead, configChangeEmitter } from '../config.js';
import { onPlayer } from '../utils/Player.js';
import { t } from 'i18next';

const RYD_API_BASE = 'https://returnyoutubedislikeapi.com/votes?videoId=';
const RYD_CACHE_MAX = 200;
// YouTube redraws the label and the panel whenever they open, so look for them at a steady, cheap pace
const REFRESH_MS = 400;
const rydCache = new Map();
const rydInFlight = new Map();

export function formatCompactCount(count) {
    const num = Number(count);
    if (!isFinite(num) || num < 0) return '0';
    if (num >= 1000000) return `${(num / 1000000).toFixed(num >= 10000000 ? 0 : 1).replace(/\.0$/, '')}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(num >= 10000 ? 0 : 1).replace(/\.0$/, '')}K`;
    return String(Math.round(num));
}

function fetchDislikeCount(videoId) {
    if (!videoId) return Promise.resolve(null);
    if (rydCache.has(videoId)) return Promise.resolve(rydCache.get(videoId));
    if (rydInFlight.has(videoId)) return rydInFlight.get(videoId);

    const req = fetch(`${RYD_API_BASE}${encodeURIComponent(videoId)}`)
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
            rydInFlight.delete(videoId);
            if (data && typeof data.dislikes === 'number') {
                if (rydCache.size >= RYD_CACHE_MAX) {
                    const oldestKey = rydCache.keys().next().value;
                    rydCache.delete(oldestKey);
                }
                rydCache.set(videoId, data.dislikes);
                return data.dislikes;
            }
            return null;
        })
        .catch(() => {
            rydInFlight.delete(videoId);
            return null;
        });

    rydInFlight.set(videoId, req);
    return req;
}

// Adds "19K Dislikes" next to "111K Likes" in the Description panel
export function showInDescription(header, count, label) {
    const first = header.querySelector('[idomkey="factoid-0"]');
    if (!first || !first.parentElement) return false;
    const row = first.parentElement;

    let factoid = row.querySelector('.ttx-ryd-count');
    if (!factoid) {
        factoid = first.cloneNode(true);
        if (factoid.children.length < 2) return false;
        factoid.removeAttribute('idomkey');
        factoid.classList.add('ttx-ryd-count');
        // Likes, views and date. When the creator hides the likes, dislikes take the first place.
        const hasLikes = Boolean(row.querySelector('[idomkey="factoid-2"]'));
        row.insertBefore(factoid, hasLikes ? first.nextSibling : first);
    }
    if (factoid.children[0].textContent !== count) factoid.children[0].textContent = count;
    if (factoid.children[1].textContent !== label) factoid.children[1].textContent = label;
    factoid.setAttribute('aria-label', `${count} ${label}`);

    // YouTube gives each one a third of the row, so a fourth would wrap. Size them by their text instead.
    row.style.display = 'flex';
    row.style.flexWrap = 'nowrap';
    row.style.justifyContent = 'space-around';
    for (const item of Array.from(row.children)) {
        item.style.flex = '0 1 auto';
        item.style.width = 'auto';
        item.style.minWidth = '0';
    }
    return true;
}

// Adds the count to the text under the selected dislike button. The button itself has only room for its icon.
export function showInButtonLabel(button, count) {
    const label = button.querySelector('yt-formatted-string');
    if (!label || !label.textContent) return false;

    let badge = label.querySelector('.ttx-ryd-count');
    if (!badge) {
        badge = document.createElement('span');
        badge.className = 'ttx-ryd-count';
        label.appendChild(badge);
    }
    const text = ` ${count}`;
    if (badge.textContent !== text) badge.textContent = text;
    return true;
}

class ReturnYouTubeDislikeHandler {
    #player = null;
    #currentVideoId = null;
    #currentDislikes = null;
    #refreshTimer = null;

    constructor() {
        onPlayer((player) => {
            this.#player = player;
            this.#player.addEventListener('onStateChange', this.#onPlayerChange);
            this.#onPlayerChange();
        });

        window.addEventListener('hashchange', () => {
            setTimeout(() => this.#onPlayerChange(), 300);
        });

        configChangeEmitter.addEventListener('configChange', (event) => {
            if (event.detail?.key === 'enableReturnYouTubeDislike') this.#onPlayerChange();
        });
    }

    #stop() {
        clearInterval(this.#refreshTimer);
        this.#refreshTimer = null;
        document.querySelectorAll('.ttx-ryd-count').forEach(el => el.remove());
    }

    #onPlayerChange = () => {
        if (!configRead('enableReturnYouTubeDislike')) {
            this.#currentVideoId = null;
            this.#stop();
            return;
        }
        const videoId = this.#player?.getVideoData?.()?.video_id;
        if (!videoId || videoId === this.#currentVideoId) return;

        this.#currentVideoId = videoId;
        this.#currentDislikes = null;
        this.#stop();
        fetchDislikeCount(videoId).then(dislikes => {
            if (this.#currentVideoId !== videoId || dislikes === null) return;
            this.#currentDislikes = dislikes;
            clearInterval(this.#refreshTimer);
            this.#refreshTimer = setInterval(this.#refresh, REFRESH_MS);
            this.#refresh();
        });
    };

    #refresh = () => {
        if (this.#currentDislikes === null || !location.hash.startsWith('#/watch')) return;
        const count = formatCompactCount(this.#currentDislikes);
        const header = document.querySelector('ytlr-video-description-header-renderer');
        if (header) showInDescription(header, count, t('player.dislikes'));
        const button = document.querySelector('yt-icon-button[idomkey="dislike-button"]');
        if (button) showInButtonLabel(button, count);
    };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.returnYouTubeDislikeHandler = new ReturnYouTubeDislikeHandler();
}
