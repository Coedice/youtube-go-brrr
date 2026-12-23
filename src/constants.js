/**
 * Constants and configuration values for YouTube Go Brrr extension
 */

// Default Settings
const DEFAULT_SPEED = 2.3;
const DEFAULT_GENRE_SPEEDS = {
    Music: 1,
    Comedy: 1,
};
const DEFAULT_CHANNEL_SPEEDS = {};
const DEFAULT_VIDEO_SPEEDS = {};
const DEFAULT_DISABLED_VIDEO_IDS = {};

// Speed Limits
const MIN_SPEED = 0.25;
const MAX_SPEED = 16;
const SPEED_STEP = 0.1;
const NORMAL_SPEED = 1;

// Timing/Delays (in milliseconds)
const CHANNEL_RESOLVE_DELAY = 500;
const MAX_CHANNEL_RESOLVE_ATTEMPTS = 10;
const CONTENT_SCRIPT_INJECTION_WAIT = 1000;
const STATUS_MESSAGE_TIMEOUT = 2000;
// After new media starts loading, rate changes we didn't make are the player
// resetting the rate, not the user
const MEDIA_LOAD_WINDOW = 3000;

// Media events that mean a video has (re)loaded or started playing
const MEDIA_LOAD_EVENTS = ['emptied', 'loadstart', 'loadedmetadata', 'canplay', 'playing'];

// Playback rates closer than this count as equal
const SPEED_EPSILON = 0.001;

// Gap between the player bar speed panel and the player's edges (px)
const PANEL_EDGE_GAP = 12;

// Video ID Display
const VIDEO_ID_DISPLAY_LENGTH = 6;

// Storage Keys
const STORAGE_KEYS = {
    DEFAULT_SPEED: 'defaultSpeed',
    GENRE_SPEEDS: 'genreSpeeds',
    CHANNEL_SPEEDS: 'channelSpeeds',
    VIDEO_SPEEDS: 'videoSpeeds',
    DISABLED_VIDEO_IDS: 'disabledVideoIds',
};

// Storage Area
const STORAGE_AREA = 'sync';

// Message Actions
const MESSAGE_ACTIONS = {
    INSTALL: 'install',
    PING: 'ping',
    GET_SPEED: 'getSpeed',
    GET_VIDEO_INFO: 'getVideoInfo',
    REAPPLY_SPEED: 'reapplySpeed',
    GET_VIDEO_ID: 'getVideoId',
    GET_CHANNEL_INFO: 'getChannelInfo',
    GET_GENRE_INFO: 'getGenreInfo',
    GET_SETTINGS: 'getSettings',
    UPDATE_SETTINGS: 'updateSettings',
};

// Regex Patterns
const PATTERNS = {
    // YouTube video ID: 11 characters of alphanumeric, underscore, or hyphen
    VIDEO_ID: /[?&]v=([a-zA-Z0-9_-]{11})/,
    SHORTS_VIDEO_ID: /\/shorts\/([a-zA-Z0-9_-]{11})/,
    // URL patterns
    HANDLE: /\/(@[^/?#]+)/,
    CHANNEL_ID: /\/channel\/([^/?#]+)/,
    // Unicode escape pattern
    UNICODE_ESCAPE: /\\u[\dA-Fa-f]{4}/g,
};

// DOM Selectors
const SELECTORS = {
    VIDEO: 'video',
    // The player's JSON-LD, which YouTube rewrites on every in-app navigation
    MICROFORMAT_JSON_LD: 'player-microformat-renderer script[type="application/ld+json"]',
    // Server-rendered microformat, only accurate for the first page loaded
    VIDEO_ID_META: '#watch7-content meta[itemprop="identifier"]',
    GENRE_META: '#watch7-content meta[itemprop="genre"]',
    // The watch page; its video-id attribute says which video it shows
    WATCH_PAGE: 'ytd-watch-flexy',
    // The main player and its control bar, where the speed button goes
    PLAYER: '#movie_player',
    PLAYER_SETTINGS_BUTTON: '.ytp-settings-button',
    PLAYER_CHROME_BOTTOM: '.ytp-chrome-bottom',
    WATCH_CHANNEL: [
        'ytd-watch-metadata #owner ytd-channel-name a',
        'ytd-video-owner-renderer ytd-channel-name a',
        '#owner #channel-name a',
    ],
    SHORTS_CHANNEL: [
        'ytd-reel-video-renderer[is-active] yt-reel-channel-bar-view-model a',
        'ytd-reel-video-renderer[is-active] #channel-name a',
        'yt-reel-channel-bar-view-model a',
    ],
};

// DOM Events
const DOM_EVENTS = {
    POP_STATE: 'popstate',
    YT_NAVIGATE_FINISH: 'yt-navigate-finish',
};

/**
 * Read settings, filling in defaults only for keys that were never saved.
 *
 * Don't pass the defaults to chrome.storage.sync.get: Chrome deep-merges
 * object defaults into what's stored, so the default genre rules (Music,
 * Comedy) would come back every time and could never be turned off.
 */
function readSettings(callback) {
    const defaults = {
        [STORAGE_KEYS.DEFAULT_SPEED]: DEFAULT_SPEED,
        [STORAGE_KEYS.GENRE_SPEEDS]: DEFAULT_GENRE_SPEEDS,
        [STORAGE_KEYS.CHANNEL_SPEEDS]: DEFAULT_CHANNEL_SPEEDS,
        [STORAGE_KEYS.VIDEO_SPEEDS]: DEFAULT_VIDEO_SPEEDS,
        [STORAGE_KEYS.DISABLED_VIDEO_IDS]: DEFAULT_DISABLED_VIDEO_IDS,
    };
    const fill = (stored) => {
        const out = {};
        for (const [key, value] of Object.entries(defaults)) {
            const have = stored && stored[key] !== undefined && stored[key] !== null;
            out[key] = have ? stored[key] : typeof value === 'object' ? { ...value } : value;
        }
        return out;
    };
    chrome.storage.sync.get(Object.keys(defaults), (stored) => {
        callback(chrome.runtime.lastError ? fill({}) : fill(stored), fill({}));
    });
}

const EXPORTED_CONSTANTS = {
    readSettings,
    DEFAULT_SPEED,
    DEFAULT_GENRE_SPEEDS,
    DEFAULT_CHANNEL_SPEEDS,
    DEFAULT_VIDEO_SPEEDS,
    DEFAULT_DISABLED_VIDEO_IDS,
    MIN_SPEED,
    MAX_SPEED,
    SPEED_STEP,
    NORMAL_SPEED,
    CHANNEL_RESOLVE_DELAY,
    MAX_CHANNEL_RESOLVE_ATTEMPTS,
    CONTENT_SCRIPT_INJECTION_WAIT,
    STATUS_MESSAGE_TIMEOUT,
    MEDIA_LOAD_WINDOW,
    MEDIA_LOAD_EVENTS,
    SPEED_EPSILON,
    PANEL_EDGE_GAP,
    VIDEO_ID_DISPLAY_LENGTH,
    STORAGE_KEYS,
    STORAGE_AREA,
    MESSAGE_ACTIONS,
    PATTERNS,
    SELECTORS,
    DOM_EVENTS,
};

// Export for use in other modules (CommonJS) and expose for tests.
if (typeof module !== 'undefined' && module.exports) {
    module.exports = EXPORTED_CONSTANTS;
    if (typeof globalThis !== 'undefined') {
        Object.assign(globalThis, EXPORTED_CONSTANTS);
    }
}
