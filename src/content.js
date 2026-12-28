/**
 * Content script - runs on YouTube pages to control video playback speed.
 *
 * Runs in Chrome's isolated world, so page globals such as
 * window.ytInitialPlayerResponse are not visible here and patching
 * history.pushState has no effect on YouTube's own navigation. Everything
 * below works from the DOM and DOM events only.
 */

class YouTubeSpeedController {
    constructor() {
        // Speed the extension wants for the current video (null until known)
        this.targetSpeed = null;
        // Speed the user picked by hand in YouTube's own controls, if any
        this.userSpeed = null;
        // The video the current targetSpeed was worked out for
        this.currentVideoId = null;
        // Bumped on every refresh so a slow, stale refresh can't win a race
        this.refreshToken = 0;
        // Until this time, a rate change we didn't make is the player resetting
        // the rate on new media, not the user
        this.loadWindowUntil = 0;
        // This copy's own runtime: its id disappears once the extension is
        // reloaded or updated and this script is orphaned
        this.runtime = chrome.runtime;
        // What the current speed was worked out from, for the player bar UI
        this.info = { videoId: null, channel: null, genres: [] };
        this.source = null;
        this.listeners = [];
        this.init();
    }

    init() {
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) =>
            this.handleMessage(request, sendResponse)
        );

        chrome.storage.onChanged.addListener((changes, areaName) => {
            if (areaName === STORAGE_AREA) {
                this.refresh();
            }
        });

        // YouTube is a single-page app: these fire on every in-app navigation,
        // including playlist next, autoplay and swiping between Shorts.
        document.addEventListener(DOM_EVENTS.YT_NAVIGATE_FINISH, () => this.refresh());
        window.addEventListener(DOM_EVENTS.POP_STATE, () => this.refresh());

        // Media events don't bubble, but a capturing listener on the document
        // still sees them for every <video>, including ones added later (the
        // hover preview player, the Shorts player, ad media).
        for (const type of MEDIA_LOAD_EVENTS) {
            document.addEventListener(type, (e) => this.onMediaEvent(e), true);
        }
        document.addEventListener('ratechange', (e) => this.onRateChange(e), true);

        // YouTube sometimes swaps in a brand-new <video> (Shorts, previews),
        // which starts at 1x before it has any media to fire events for.
        new MutationObserver((mutations) => this.onMutations(mutations)).observe(
            document.documentElement,
            { childList: true, subtree: true }
        );

        this.refresh();
    }

    handleMessage(request, sendResponse) {
        if (!this.isContextValid()) return;

        const action = request.action;
        if (action === MESSAGE_ACTIONS.PING) {
            sendResponse({ status: 'ready' });
        } else if (action === MESSAGE_ACTIONS.GET_SPEED) {
            sendResponse({ speed: this.effectiveSpeed() || NORMAL_SPEED });
        } else if (action === MESSAGE_ACTIONS.GET_VIDEO_ID) {
            sendResponse({ videoId: this.getVideoId() });
        } else if (action === MESSAGE_ACTIONS.GET_VIDEO_INFO) {
            this.extractVideoInfo().then(sendResponse);
            return true; // async response
        } else if (action === MESSAGE_ACTIONS.GET_CHANNEL_INFO) {
            this.extractVideoInfo().then((info) => sendResponse({ channel: info.channel }));
            return true;
        } else if (action === MESSAGE_ACTIONS.GET_GENRE_INFO) {
            this.extractVideoInfo().then((info) => sendResponse({ genres: info.genres }));
            return true;
        } else if (action === MESSAGE_ACTIONS.REAPPLY_SPEED) {
            // A rule was just changed: it wins over a manual speed
            this.reapply();
            sendResponse({ success: true });
        }
    }

    /**
     * The extension was reloaded or updated: this copy of the script is
     * orphaned and must stop touching the page.
     */
    isContextValid() {
        try {
            return !!(this.runtime && this.runtime.id);
        } catch (e) {
            return false;
        }
    }

    /**
     * Call fn whenever the speed or what it was worked out from changes.
     */
    subscribe(fn) {
        this.listeners.push(fn);
    }

    notify() {
        for (const fn of this.listeners) {
            try {
                fn(this);
            } catch (e) {
                console.error('YouTube Go Brrr: listener failed', e);
            }
        }
    }

    /**
     * A rule was just changed: it wins over a manual speed.
     */
    reapply() {
        this.userSpeed = null;
        return this.refresh();
    }

    /**
     * Set the speed for this video only, like YouTube's own speed menu.
     */
    setManualSpeed(speed) {
        this.userSpeed = speed;
        this.applyToAllVideos();
        this.notify();
    }

    effectiveSpeed() {
        if (this.source === 'shorts') return NORMAL_SPEED;
        return this.userSpeed !== null ? this.userSpeed : this.targetSpeed;
    }

    /**
     * Work out the speed for the current page and apply it.
     */
    async refresh() {
        if (!this.isContextValid()) return;
        const token = ++this.refreshToken;

        const videoId = this.getVideoId();
        if (videoId !== this.currentVideoId) {
            // New video: forget any manual speed from the last one
            // Keep the previous target until the new one is known, so the
            // player's reset during the lookup doesn't drop to 1x
            this.currentVideoId = videoId;
            this.userSpeed = null;
            // Until the lookup finishes, nothing is known about this video:
            // the panel must not offer the last video's rules for it
            this.info = { videoId, channel: null, genres: [] };
            this.openLoadWindow();
            this.notify();
        }

        let resolved;
        let info = { videoId, channel: null, genres: [] };
        if (!videoId) {
            // Home, search, channel pages: only hover previews play here
            resolved = { speed: await this.getDefaultSpeed(), source: 'default' };
        } else if (this.isShorts()) {
            // Shorts always play at normal speed: no rule or default applies
            resolved = { speed: NORMAL_SPEED, source: 'shorts' };
        } else {
            const settings = await this.getSettings();
            if (token !== this.refreshToken) return;
            if (settings[STORAGE_KEYS.DISABLED_VIDEO_IDS][videoId]) {
                resolved = { speed: NORMAL_SPEED, source: 'disabled' };
            } else {
                info = await this.extractVideoInfo();
                resolved = this.resolveSpeed(info, settings);
            }
        }

        // A newer navigation started while we were waiting
        if (token !== this.refreshToken) return;
        this.targetSpeed = resolved.speed;
        this.source = resolved.source;
        this.info = info;
        this.applyToAllVideos();
        this.notify();
    }

    applyToAllVideos() {
        for (const video of document.querySelectorAll(SELECTORS.VIDEO)) {
            this.applyToVideo(video);
        }
    }

    applyToVideo(video) {
        const speed = this.effectiveSpeed();
        if (!speed || !video) return;
        // The browser silently resets playbackRate to defaultPlaybackRate
        // whenever the player loads new media (next video, ad, Shorts swipe),
        // so set both and that reset lands on our speed.
        if (Math.abs(video.defaultPlaybackRate - speed) > SPEED_EPSILON) {
            video.defaultPlaybackRate = speed;
        }
        if (Math.abs(video.playbackRate - speed) > SPEED_EPSILON) {
            video.playbackRate = speed;
        }
    }

    onMutations(mutations) {
        if (!this.isContextValid()) return;
        for (const mutation of mutations) {
            for (const node of mutation.addedNodes) {
                if (node.nodeType !== Node.ELEMENT_NODE) continue;
                if (node.nodeName === 'VIDEO') {
                    this.applyToVideo(node);
                } else {
                    for (const video of node.getElementsByTagName('video')) {
                        this.applyToVideo(video);
                    }
                }
            }
        }
    }

    openLoadWindow() {
        this.loadWindowUntil = Date.now() + MEDIA_LOAD_WINDOW;
    }

    onMediaEvent(event) {
        if (!(event.target instanceof HTMLMediaElement)) return;
        if (!this.isContextValid()) return;

        if (event.type === 'loadstart' || event.type === 'emptied') {
            // New media (next video, ad, ad -> content): the browser resets
            // playbackRate to 1 and YouTube then sets its own rate.
            this.openLoadWindow();
            if (this.getVideoId() !== this.currentVideoId) {
                // Navigation we didn't hear about (e.g. autoplay): re-resolve
                this.refresh();
                return;
            }
        }
        this.applyToVideo(event.target);
    }

    onRateChange(event) {
        const video = event.target;
        if (!(video instanceof HTMLMediaElement)) return;
        if (!this.isContextValid()) return;

        const speed = this.effectiveSpeed();
        if (!speed || Math.abs(video.playbackRate - speed) <= SPEED_EPSILON) return;

        const loading = Date.now() < this.loadWindowUntil || video.readyState === 0;
        if (loading || this.targetSpeed === null) {
            // The player resetting the rate for new media: put ours back
            this.applyToVideo(video);
        } else {
            // Changed through YouTube's own controls: respect it for this video
            this.userSpeed = video.playbackRate;
            this.notify();
        }
    }

    async extractVideoInfo(
        maxAttempts = MAX_CHANNEL_RESOLVE_ATTEMPTS,
        delayMs = CHANNEL_RESOLVE_DELAY
    ) {
        const videoId = this.getVideoId();
        let channel = null;
        let genres = [];

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            if (videoId !== this.getVideoId()) break; // navigated away
            const microformat = this.getMicroformat(videoId);
            channel = (microformat && microformat.channel) || this.getChannelFromDom(videoId);
            genres = microformat && microformat.genre ? [microformat.genre] : [];
            if (!genres.length) {
                const metaGenre = this.getGenreFromMeta(videoId);
                if (metaGenre) genres = [metaGenre];
            }
            // Shorts have no genre metadata, so a channel is all we'll get
            if (channel && (genres.length || this.isShorts())) break;
            if (!videoId) break;
            if (attempt < maxAttempts) {
                await new Promise((r) => setTimeout(r, delayMs));
            }
        }

        if (!channel) channel = this.extractChannelFromUrl();
        return { videoId, channel, genres };
    }

    /**
     * The player's JSON-LD block. Unlike the copy in <head> and the inline
     * ytInitialPlayerResponse, YouTube rewrites it on every in-app navigation,
     * and it names the video it describes, so stale data can be detected.
     */
    getMicroformat(videoId) {
        if (!videoId) return null;
        const script = document.querySelector(SELECTORS.MICROFORMAT_JSON_LD);
        if (!script) return null;
        try {
            const data = JSON.parse(script.textContent);
            const ids = [data['@id'], data.embedUrl, data.url].filter(Boolean).join(' ');
            if (!ids.includes(videoId)) return null;
            const author = data.author;
            const channel = typeof author === 'string' ? author : author && author.name;
            const genre = Array.isArray(data.genre) ? data.genre[0] : data.genre;
            return {
                channel: channel ? decodeText(channel).trim() : null,
                genre: genre ? decodeText(genre).trim() : null,
            };
        } catch (e) {
            return null;
        }
    }

    /**
     * Server-rendered genre meta tag. Never updated after the first page
     * load, so only trust it when it names the current video.
     */
    getGenreFromMeta(videoId) {
        if (!videoId) return null;
        const idMeta = document.querySelector(SELECTORS.VIDEO_ID_META);
        if (!idMeta || idMeta.content !== videoId) return null;
        const genreMeta = document.querySelector(SELECTORS.GENRE_META);
        return genreMeta && genreMeta.content ? decodeText(genreMeta.content).trim() : null;
    }

    getChannelFromDom(videoId) {
        if (this.isShorts()) {
            return firstText(SELECTORS.SHORTS_CHANNEL);
        }
        // Hidden pages (home, search, an earlier Short) stay in the DOM, so
        // only look inside the watch page, and only once it shows this video.
        const watch = document.querySelector(SELECTORS.WATCH_PAGE);
        if (!watch || (videoId && watch.getAttribute('video-id') !== videoId)) return null;
        return firstText(SELECTORS.WATCH_CHANNEL, watch);
    }

    // Kept for older callers
    getChannelName() {
        return this.getChannelFromDom(this.getVideoId()) || this.extractChannelFromUrl();
    }

    async resolveChannelName() {
        const info = await this.extractVideoInfo();
        return info.channel;
    }

    extractGenres() {
        const videoId = this.getVideoId();
        const microformat = this.getMicroformat(videoId);
        if (microformat && microformat.genre) return [microformat.genre];
        const metaGenre = this.getGenreFromMeta(videoId);
        return metaGenre ? [metaGenre] : [];
    }

    isShorts() {
        return PATTERNS.SHORTS_VIDEO_ID.test(window.location.pathname);
    }

    extractChannelFromUrl() {
        const url = window.location.href;

        const handleMatch = url.match(PATTERNS.HANDLE);
        if (handleMatch && handleMatch[1]) {
            return handleMatch[1];
        }

        const channelIdMatch = url.match(PATTERNS.CHANNEL_ID);
        if (channelIdMatch && channelIdMatch[1]) {
            return channelIdMatch[1];
        }

        return null;
    }

    getVideoId() {
        // Handles both /watch?v=VIDEO_ID and /shorts/VIDEO_ID
        const url = window.location.href;

        const watchMatch = url.match(PATTERNS.VIDEO_ID);
        if (watchMatch && watchMatch[1]) {
            return watchMatch[1];
        }

        const shortsMatch = url.match(PATTERNS.SHORTS_VIDEO_ID);
        if (shortsMatch && shortsMatch[1]) {
            return shortsMatch[1];
        }

        return null;
    }

    getSettings() {
        return new Promise((resolve) => {
            try {
                readSettings(resolve);
            } catch (e) {
                // Extension context invalidated: carry on with the defaults
                resolve({
                    [STORAGE_KEYS.DEFAULT_SPEED]: DEFAULT_SPEED,
                    [STORAGE_KEYS.GENRE_SPEEDS]: { ...DEFAULT_GENRE_SPEEDS },
                    [STORAGE_KEYS.CHANNEL_SPEEDS]: { ...DEFAULT_CHANNEL_SPEEDS },
                    [STORAGE_KEYS.VIDEO_SPEEDS]: { ...DEFAULT_VIDEO_SPEEDS },
                    [STORAGE_KEYS.DISABLED_VIDEO_IDS]: { ...DEFAULT_DISABLED_VIDEO_IDS },
                });
            }
        });
    }

    async getDefaultSpeed() {
        const settings = await this.getSettings();
        return settings[STORAGE_KEYS.DEFAULT_SPEED];
    }

    async getApplicableSpeed(videoInfo) {
        const settings = await this.getSettings();
        return this.determineSpeed(videoInfo, settings);
    }

    determineSpeed(videoInfo, settings) {
        return this.resolveSpeed(videoInfo, settings).speed;
    }

    /**
     * The speed for a video and which kind of rule it came from.
     */
    resolveSpeed(videoInfo, settings) {
        const { channel, genres = [], videoId } = videoInfo;
        const videoSpeeds = settings[STORAGE_KEYS.VIDEO_SPEEDS] || {};
        const channelSpeeds = settings[STORAGE_KEYS.CHANNEL_SPEEDS] || {};
        const genreSpeeds = settings[STORAGE_KEYS.GENRE_SPEEDS] || {};

        // Video-specific speed (highest priority)
        if (videoId && videoSpeeds[videoId]) {
            return { speed: videoSpeeds[videoId], source: 'video' };
        }

        // Channel speed, case-insensitive
        const channelSpeed = findCaseInsensitive(channelSpeeds, channel);
        if (channelSpeed !== undefined) {
            return { speed: channelSpeed, source: 'channel' };
        }

        // Genre speed: if several genres match, the slowest wins
        let lowestGenreSpeed = null;
        for (const genre of genres) {
            const genreSpeed = findCaseInsensitive(genreSpeeds, genre);
            if (genreSpeed !== undefined) {
                if (lowestGenreSpeed === null || genreSpeed < lowestGenreSpeed) {
                    lowestGenreSpeed = genreSpeed;
                }
            }
        }
        if (lowestGenreSpeed !== null) {
            return { speed: lowestGenreSpeed, source: 'genre' };
        }

        return { speed: settings[STORAGE_KEYS.DEFAULT_SPEED], source: 'default' };
    }

    async isVideoDisabled(videoId) {
        if (!videoId) return false;
        const settings = await this.getSettings();
        return !!settings[STORAGE_KEYS.DISABLED_VIDEO_IDS][videoId];
    }
}

function findCaseInsensitive(map, name) {
    if (!name || !map) return undefined;
    const key = Object.keys(map).find((k) => k.toLowerCase() === name.toLowerCase());
    return key === undefined ? undefined : map[key];
}

function firstText(selectors, root = document) {
    for (const selector of selectors) {
        for (const el of root.querySelectorAll(selector)) {
            const text = el.textContent && el.textContent.trim();
            if (text) return text;
        }
    }
    return null;
}

// Decode HTML entities (&amp;) and stray unicode escapes (&)
function decodeText(text) {
    const textarea = document.createElement('textarea');
    textarea.innerHTML = text;
    return textarea.value.replace(PATTERNS.UNICODE_ESCAPE, (match) =>
        String.fromCharCode(parseInt(match.slice(2), 16))
    );
}

// This script can end up injected into a tab that already has it (e.g. after
// the extension is updated); only ever run one live controller per page.
if (!window.__youtubeGoBrrr || !window.__youtubeGoBrrr.isContextValid()) {
    window.__youtubeGoBrrr = new YouTubeSpeedController();
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = YouTubeSpeedController;
}
