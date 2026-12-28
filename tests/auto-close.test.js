/**
 * Tests for closing the tab when a video finishes.
 *
 * The SponsorBlock case is the one a plain 'ended' listener misses: skipping an
 * outro that runs to the end pauses the video, seeks to its duration and
 * calls play(). YouTube fires pause/seeking/waiting at the end but no 'ended'.
 */

describe('EndOfVideoCloser', () => {
    let storage;
    let sendMessage;

    function load() {
        delete window.__youtubeGoBrrrCloser;
        jest.isolateModules(() => {
            require('../src/auto-close.js');
        });
        return window.__youtubeGoBrrrCloser;
    }

    function watchPage({ playerClass = '', extra = '' } = {}) {
        document.body.innerHTML = `
            <div id="movie_player" class="html5-video-player ${playerClass}">
                <video id="main"></video>
            </div>${extra}`;
        return document.getElementById('main');
    }

    // jsdom has no media pipeline: give the element the state we need
    function setState(video, { currentTime, duration = 480.361, paused = false }) {
        Object.defineProperty(video, 'currentTime', { value: currentTime, configurable: true });
        Object.defineProperty(video, 'duration', { value: duration, configurable: true });
        Object.defineProperty(video, 'paused', { value: paused, configurable: true });
    }

    function fire(video, type, state) {
        setState(video, state);
        video.dispatchEvent(new Event(type));
    }

    // Seen playing mid-video, so reaching the end counts
    function playMidway(video, duration = 480.361) {
        fire(video, 'playing', { currentTime: 120, duration });
        fire(video, 'timeupdate', { currentTime: 121, duration });
    }

    // What SponsorBlock does on Chrome for a segment ending at the video's end
    function sponsorBlockSkipToEnd(video, duration = 480.361) {
        fire(video, 'pause', { currentTime: duration, duration, paused: true });
        fire(video, 'seeking', { currentTime: duration, duration });
        fire(video, 'play', { currentTime: duration, duration });
        fire(video, 'waiting', { currentTime: duration, duration });
        // YouTube's player then restarts the video from the beginning
        fire(video, 'playing', { currentTime: 0.4, duration });
    }

    async function afterSettle() {
        await jest.advanceTimersByTimeAsync(END_SETTLE_DELAY + AUTOPLAY_COUNTDOWN_WAIT + 500);
    }

    const closeCalls = () =>
        sendMessage.mock.calls.filter(([m]) => m.action === MESSAGE_ACTIONS.CLOSE_TAB).length;

    beforeEach(() => {
        jest.resetModules();
        jest.useFakeTimers();
        window.history.replaceState({}, '', '/watch?v=jJLm0ET2v4s');
        storage = {};
        sendMessage = jest.fn();
        global.chrome = {
            runtime: { id: 'test-extension', lastError: null, sendMessage },
            storage: {
                sync: {
                    get: jest.fn((keys, cb) => cb({ ...storage })),
                    set: jest.fn(),
                    remove: jest.fn(),
                },
                local: { get: jest.fn((keys, cb) => cb({})), set: jest.fn((d, cb) => cb && cb()) },
            },
        };
        require('../src/constants.js');
    });

    afterEach(() => {
        delete chrome.runtime.id;
        jest.useRealTimers();
    });

    it('closes the tab when the video plays to the end', async () => {
        const video = watchPage();
        load();
        playMidway(video);
        fire(video, 'ended', { currentTime: 480.361, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(1);
    });

    it('closes the tab when SponsorBlock skips an outro to the end (no ended event)', async () => {
        const video = watchPage();
        load();
        playMidway(video);
        sponsorBlockSkipToEnd(video);
        await afterSettle();
        expect(closeCalls()).toBe(1);
    });

    it('closes when a skip lands just short of the end', async () => {
        const video = watchPage();
        load();
        playMidway(video);
        fire(video, 'seeked', { currentTime: 480.2 });
        await afterSettle();
        expect(closeCalls()).toBe(1);
    });

    it('does not close for a skip that lands well before the end', async () => {
        const video = watchPage();
        load();
        playMidway(video);
        fire(video, 'seeked', { currentTime: 468.828 });
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('does not close when an ad finishes', async () => {
        const video = watchPage({ playerClass: 'ad-showing' });
        load();
        fire(video, 'playing', { currentTime: 5, duration: 15 });
        fire(video, 'ended', { currentTime: 15, duration: 15, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('does not close for a short pre-roll ad once the ad class has gone', async () => {
        // Armed by the ad's own playback would be wrong: ads never arm it
        const video = watchPage({ playerClass: 'ad-showing' });
        load();
        fire(video, 'playing', { currentTime: 5, duration: 15 });
        document.getElementById('movie_player').classList.remove('ad-showing');
        fire(video, 'pause', { currentTime: 15, duration: 15, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('does not close a video it never saw playing (opened at its end)', async () => {
        const video = watchPage();
        load();
        fire(video, 'pause', { currentTime: 480.361, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('does not close when the setting is off', async () => {
        storage.closeTabOnEnd = false;
        const video = watchPage();
        load();
        playMidway(video);
        fire(video, 'ended', { currentTime: 480.361, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('does not close when a playlist has a next video', async () => {
        window.history.replaceState({}, '', '/watch?v=jJLm0ET2v4s&list=PL1');
        const video = watchPage({
            extra: `<ytd-playlist-panel-renderer>
                <ytd-playlist-panel-video-renderer selected></ytd-playlist-panel-video-renderer>
                <ytd-playlist-panel-video-renderer></ytd-playlist-panel-video-renderer>
            </ytd-playlist-panel-renderer>`,
        });
        load();
        playMidway(video);
        fire(video, 'ended', { currentTime: 480.361, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('closes at the end of the last video in a playlist', async () => {
        window.history.replaceState({}, '', '/watch?v=jJLm0ET2v4s&list=PL1');
        const video = watchPage({
            extra: `<ytd-playlist-panel-renderer>
                <ytd-playlist-panel-video-renderer></ytd-playlist-panel-video-renderer>
                <ytd-playlist-panel-video-renderer selected></ytd-playlist-panel-video-renderer>
            </ytd-playlist-panel-renderer>`,
        });
        load();
        playMidway(video);
        fire(video, 'ended', { currentTime: 480.361, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(1);
    });

    it('does not close while an autoplay countdown is running', async () => {
        const video = watchPage({
            extra: `<button class="ytp-autonav-toggle-button" aria-checked="true"></button>
                <div class="ytp-autonav-endscreen-countdown-overlay"></div>`,
        });
        load();
        playMidway(video);
        fire(video, 'ended', { currentTime: 480.361, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('closes when autoplay is off even if the countdown markup exists', async () => {
        const video = watchPage({
            extra: `<button class="ytp-autonav-toggle-button" aria-checked="false"></button>
                <div class="ytp-autonav-endscreen-countdown-overlay" style="display: none"></div>`,
        });
        load();
        playMidway(video);
        fire(video, 'ended', { currentTime: 480.361, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(1);
    });

    it('waits for an autoplay countdown that appears just after the end', async () => {
        const video = watchPage({
            extra: `<button class="ytp-autonav-toggle-button" aria-checked="true"></button>
                <div class="ytp-autonav-endscreen-countdown-overlay" style="display: none"></div>`,
        });
        load();
        playMidway(video);
        fire(video, 'timeupdate', { currentTime: 480.0 });
        // YouTube shows "Up next" a little after the end
        await jest.advanceTimersByTimeAsync(END_SETTLE_DELAY + 500);
        document.querySelector('.ytp-autonav-endscreen-countdown-overlay').style.display = '';
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('closes with autoplay on when no countdown shows (end screen hidden)', async () => {
        const video = watchPage({
            extra: `<button class="ytp-autonav-toggle-button" aria-checked="true"></button>
                <div class="ytp-autonav-endscreen-countdown-overlay" style="display: none"></div>`,
        });
        load();
        playMidway(video);
        fire(video, 'ended', { currentTime: 480.361, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(1);
    });

    it('does not close when the page moved on to another video before it settled', async () => {
        const video = watchPage();
        load();
        playMidway(video);
        fire(video, 'ended', { currentTime: 480.361, paused: true });
        window.history.replaceState({}, '', '/watch?v=AAAAAAAAAAA');
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('never closes Shorts or live streams', async () => {
        window.history.replaceState({}, '', '/shorts/jJLm0ET2v4s');
        let video = watchPage();
        load();
        playMidway(video, 30);
        fire(video, 'ended', { currentTime: 30, duration: 30, paused: true });

        window.history.replaceState({}, '', '/watch?v=jJLm0ET2v4s');
        video = watchPage({ playerClass: 'ytp-live' });
        playMidway(video);
        fire(video, 'ended', { currentTime: 480.361, paused: true });

        video = watchPage();
        fire(video, 'playing', { currentTime: 100, duration: Infinity });
        fire(video, 'pause', { currentTime: Infinity, duration: Infinity, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('ignores videos outside the main player (hover previews)', async () => {
        document.body.innerHTML = '<div id="movie_player"></div><video id="preview"></video>';
        const video = document.getElementById('preview');
        load();
        playMidway(video);
        fire(video, 'ended', { currentTime: 480.361, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(0);
    });

    it('asks to close only once per play-through', async () => {
        const video = watchPage();
        load();
        playMidway(video);
        fire(video, 'timeupdate', { currentTime: 480.1 });
        fire(video, 'pause', { currentTime: 480.361, paused: true });
        fire(video, 'ended', { currentTime: 480.361, paused: true });
        await afterSettle();
        expect(closeCalls()).toBe(1);
    });
});
