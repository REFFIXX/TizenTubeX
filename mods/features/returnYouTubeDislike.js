import { configRead } from '../config.js';
import { onPlayer } from '../utils/Player.js';

const RYD_API_BASE = 'https://returnyoutubedislikeapi.com/votes?videoId=';
const RYD_CACHE_MAX = 200;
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

class ReturnYouTubeDislikeHandler {
    #player = null;
    #currentVideoId = null;
    #currentDislikes = null;
    #pollTimeout = null;

    constructor() {
        onPlayer((player) => {
            this.#player = player;
            this.#player.addEventListener('onStateChange', this.#onPlayerChange);
            this.#onPlayerChange();
        });

        window.addEventListener('hashchange', () => {
            setTimeout(() => this.#onPlayerChange(), 300);
        });
    }

    #clearBadges() {
        if (typeof document === 'undefined') return;
        document.querySelectorAll('.ttx-ryd-count').forEach(el => el.remove());
    }

    #onPlayerChange = () => {
        if (!configRead('enableReturnYouTubeDislike')) {
            this.#clearBadges();
            return;
        }
        const videoId = this.#player?.getVideoData?.()?.video_id;
        if (!videoId) return;

        if (videoId !== this.#currentVideoId) {
            this.#currentVideoId = videoId;
            this.#currentDislikes = null;
            this.#clearBadges();
            fetchDislikeCount(videoId).then(dislikes => {
                if (this.#currentVideoId !== videoId || dislikes === null) return;
                this.#currentDislikes = dislikes;
                this.#scheduleButtonUpdate(0);
            });
        } else if (this.#currentDislikes !== null) {
            this.#applyDislikeLabel();
        }
    };

    #scheduleButtonUpdate(attempt) {
        clearTimeout(this.#pollTimeout);
        if (attempt > 10 || !configRead('enableReturnYouTubeDislike')) return;
        if (this.#applyDislikeLabel()) return;
        this.#pollTimeout = setTimeout(() => this.#scheduleButtonUpdate(attempt + 1), 600);
    }

    #applyDislikeLabel() {
        if (this.#currentDislikes === null) return false;
        const formatted = formatCompactCount(this.#currentDislikes);
        const candidates = Array.from(document.querySelectorAll(
            'ytlr-button-renderer, ytlr-toggle-button-renderer, [aria-label*="Dislike"], [aria-label*="dislike"]'
        ));
        const candidateSet = new Set(candidates);

        let updated = false;
        for (const el of candidates) {
            let parent = el.parentElement;
            let hasCandidateAncestor = false;
            while (parent) {
                if (candidateSet.has(parent)) {
                    hasCandidateAncestor = true;
                    break;
                }
                parent = parent.parentElement;
            }
            if (hasCandidateAncestor) continue;

            const label = el.getAttribute('aria-label') || el.querySelector('[aria-label]')?.getAttribute('aria-label') || '';
            const hasDislikeIcon = Boolean(el.querySelector('[icon*="DISLIKE"], [idomkey*="dislike"], [idomkey*="Dislike"]'));
            if (!/dislike/i.test(label) && !hasDislikeIcon) continue;

            let badge = el.querySelector('.ttx-ryd-count');
            if (!badge) {
                badge = document.createElement('span');
                badge.className = 'ttx-ryd-count';
                badge.style.marginLeft = '0.35em';
                badge.style.fontSize = '0.85em';
                badge.style.opacity = '0.9';
                el.appendChild(badge);
            }
            badge.textContent = formatted;
            updated = true;
        }
        return updated;
    }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.returnYouTubeDislikeHandler = new ReturnYouTubeDislikeHandler();
}
