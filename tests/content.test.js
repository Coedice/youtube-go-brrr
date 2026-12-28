/**
 * Tests for the content script's speed logic.
 *
 * Each case reproduces a failure seen on live YouTube: stale metadata after
 * in-app navigation, the rate falling back to 1x when new media loads (ads,
 * playlist next, Shorts), and hidden pages' players and channel names.
 */

const flush = () => new Promise((r) => setTimeout(r, 0));

function setUrl(path) {
    window.history.replaceState({}, '', path);
}

function microformat({ id, genre, author }) {
    return `<player-microformat-renderer><script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'VideoObject',
        '@id': `https://www.youtube.com/watch?v=${id}`,
        embedUrl: `https://www.youtube.com/embed/${id}`,
        genre,
        author,
    })}</script></player-microformat-renderer>`;
}

function watchPage({ id, genre, author }) {
    return `
        <ytd-watch-flexy video-id="${id}">
            <ytd-watch-metadata><div id="owner"><ytd-channel-name><a href="/@x">${author}</a></ytd-channel-name></div></ytd-watch-metadata>
            <video id="main"></video>
        </ytd-watch-flexy>
        ${microformat({ id, genre, author })}`;
}

describe('YouTubeSpeedController', () => {
    let storage;
    let messageListener;
    let storageListener;
    let Controller;

    function load() {
        delete window.__youtubeGoBrrr;
        jest.isolateModules(() => {
            Controller = require('../src/content.js');
        });
        return window.__youtubeGoBrrr;
    }

    // Let refresh() finish: it awaits storage, then metadata
    async function settle(controller) {
        for (let i = 0; i < 5; i++) await flush();
        return controller;
    }

    afterEach(() => {
        // Orphan this test's controller so its document listeners go quiet
        delete chrome.runtime.id;
    });

    beforeEach(() => {
        jest.resetModules();
        document.head.innerHTML = '';
        document.body.innerHTML = '';
        storage = {
            defaultSpeed: 2.3,
            genreSpeeds: { Music: 1 },
            channelSpeeds: {},
            videoSpeeds: {},
            disabledVideoIds: {},
        };
        global.chrome = {
            runtime: {
                id: 'test-extension',
                lastError: null,
                onMessage: { addListener: jest.fn((cb) => (messageListener = cb)) },
            },
            storage: {
                onChanged: { addListener: jest.fn((cb) => (storageListener = cb)) },
                sync: {
                    get: jest.fn((defaults, cb) => cb({ ...defaults, ...storage })),
                    set: jest.fn(),
                    remove: jest.fn(),
                },
                local: { get: jest.fn((keys, cb) => cb({})), set: jest.fn((d, cb) => cb && cb()) },
            },
        };
        require('../src/constants.js');
    });

    function ask(action) {
        return new Promise((resolve) => {
            const async = messageListener({ action }, {}, resolve);
            if (!async) return;
        });
    }

    it('applies the default speed to a non-music video', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        await settle(load());
        expect(document.getElementById('main').playbackRate).toBe(2.3);
    });

    it('applies the genre rule to a music video', async () => {
        setUrl('/watch?v=BBBBBBBBBBB');
        document.body.innerHTML = watchPage({
            id: 'BBBBBBBBBBB',
            genre: 'Music',
            author: 'Rick Astley',
        });
        await settle(load());
        expect(document.getElementById('main').playbackRate).toBe(1);
    });

    it('ignores the stale server-rendered genre after navigating away from music', async () => {
        // First page load was a music video: its meta tags never update
        document.body.innerHTML = `
            <div id="watch7-content">
                <meta itemprop="identifier" content="BBBBBBBBBBB">
                <meta itemprop="genre" content="Music">
            </div>
            <script>var ytInitialPlayerResponse = {"microformat":{"playerMicroformatRenderer":{"category":"Music"}}}</script>
            ${watchPage({ id: 'AAAAAAAAAAA', genre: 'Education', author: 'Veritasium' })}`;
        setUrl('/watch?v=AAAAAAAAAAA');
        const controller = await settle(load());

        const info = await controller.extractVideoInfo(1, 0);
        expect(info.genres).toEqual(['Education']);
        expect(document.getElementById('main').playbackRate).toBe(2.3);
    });

    it('does not trust metadata that describes a different video', async () => {
        // URL already changed, page still shows the previous (music) video
        document.body.innerHTML = watchPage({
            id: 'BBBBBBBBBBB',
            genre: 'Music',
            author: 'Rick Astley',
        });
        setUrl('/watch?v=AAAAAAAAAAA');
        const controller = load();
        const info = await controller.extractVideoInfo(1, 0);
        expect(info.genres).toEqual([]);
        expect(info.channel).toBeNull();
    });

    it('re-resolves the speed on in-app navigation', async () => {
        setUrl('/watch?v=BBBBBBBBBBB');
        document.body.innerHTML = watchPage({
            id: 'BBBBBBBBBBB',
            genre: 'Music',
            author: 'Rick Astley',
        });
        await settle(load());
        expect(document.getElementById('main').playbackRate).toBe(1);

        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        document.dispatchEvent(new Event('yt-navigate-finish'));
        await settle(window.__youtubeGoBrrr);
        expect(document.getElementById('main').playbackRate).toBe(2.3);
    });

    it('keeps the previous speed while the next video is still being looked up', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        const controller = await settle(load());
        const video = document.getElementById('main');
        expect(video.playbackRate).toBe(2.3);

        // Autoplay: URL changes before the next video's details are rendered
        setUrl('/watch?v=BBBBBBBBBBB');
        document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'BBBBBBBBBBB');
        document.dispatchEvent(new Event('yt-navigate-finish'));
        video.playbackRate = 1; // player reset for the new media
        video.dispatchEvent(new Event('ratechange'));
        expect(video.playbackRate).toBe(2.3);
        controller.refreshToken++; // abandon the pending lookup
    });

    it('always plays Shorts at normal speed, whatever the rules say', async () => {
        storage.channelSpeeds = { '@someone': 3 };
        storage.videoSpeeds = { CCCCCCCCCCC: 2 };
        setUrl('/shorts/CCCCCCCCCCC');
        document.body.innerHTML = `
            <ytd-reel-video-renderer is-active>
                <yt-reel-channel-bar-view-model><a href="/@someone/shorts">@someone</a></yt-reel-channel-bar-view-model>
                <video id="short"></video>
            </ytd-reel-video-renderer>`;
        const controller = await settle(load());
        const video = document.getElementById('short');
        expect(video.playbackRate).toBe(1);
        expect(video.defaultPlaybackRate).toBe(1);
        expect(controller.source).toBe('shorts');

        // Not even a by-hand speed changes it
        controller.setManualSpeed(2);
        expect(video.playbackRate).toBe(1);
    });

    it('drops to normal speed when moving from a video to a Short, and back after', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        const controller = await settle(load());
        const video = document.getElementById('main');
        expect(video.playbackRate).toBe(2.3);

        setUrl('/shorts/CCCCCCCCCCC');
        document.dispatchEvent(new Event('yt-navigate-finish'));
        await settle(controller);
        expect(video.playbackRate).toBe(1);
        video.playbackRate = 2; // anything else that tries to speed it up
        video.dispatchEvent(new Event('ratechange'));
        expect(video.playbackRate).toBe(1);

        setUrl('/watch?v=AAAAAAAAAAA');
        document.dispatchEvent(new Event('yt-navigate-finish'));
        await settle(controller);
        expect(video.playbackRate).toBe(2.3);
    });

    it('sets defaultPlaybackRate so a silent media reset keeps the speed', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        await settle(load());
        const video = document.getElementById('main');
        expect(video.defaultPlaybackRate).toBe(2.3);
    });

    it('puts the speed back when the player resets it while loading an ad or the next video', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        await settle(load());
        const video = document.getElementById('main');

        video.dispatchEvent(new Event('loadstart'));
        video.playbackRate = 1; // the player's reset
        video.dispatchEvent(new Event('ratechange'));
        expect(video.playbackRate).toBe(2.3);
    });

    it('respects a speed the user picks in the YouTube controls', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        const controller = await settle(load());
        const video = document.getElementById('main');
        Object.defineProperty(video, 'readyState', { value: 4 });

        controller.loadWindowUntil = 0; // well into playback
        video.playbackRate = 1.25;
        video.dispatchEvent(new Event('ratechange'));
        video.dispatchEvent(new Event('playing'));
        expect(video.playbackRate).toBe(1.25);

        // A rule changed in the popup wins again
        messageListener({ action: 'reapplySpeed' }, {}, () => {});
        await settle(controller);
        expect(video.playbackRate).toBe(2.3);
    });

    it('applies the speed to every player, not just the first <video> in the page', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = `<div id="video-preview"><video id="preview"></video></div>${watchPage(
            { id: 'AAAAAAAAAAA', genre: 'Education', author: 'Veritasium' }
        )}`;
        await settle(load());
        expect(document.getElementById('preview').playbackRate).toBe(2.3);
        expect(document.getElementById('main').playbackRate).toBe(2.3);
    });

    it('applies the speed to a <video> added later', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        await settle(load());
        const late = document.createElement('video');
        document.body.appendChild(late);
        await flush();
        expect(late.playbackRate).toBe(2.3);
    });

    it('reads the channel from the watch page, not a hidden home-page card', async () => {
        storage.channelSpeeds = { 'Rick Astley': 1.5 };
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = `
            <ytd-browse><div id="channel-name"><a>Some Other Channel</a></div></ytd-browse>
            <ytd-watch-flexy video-id="AAAAAAAAAAA">
                <ytd-watch-metadata><div id="owner"><ytd-channel-name><a>Rick Astley</a></ytd-channel-name></div></ytd-watch-metadata>
                <video id="main"></video>
            </ytd-watch-flexy>`;
        const controller = await settle(load());
        const info = await controller.extractVideoInfo(1, 0);
        expect(info.channel).toBe('Rick Astley');
    });

    it('reads the channel of a Short', async () => {
        setUrl('/shorts/CCCCCCCCCCC');
        document.body.innerHTML = `
            <ytd-reel-video-renderer is-active>
                <yt-reel-channel-bar-view-model><a href="/@someone/shorts">@someone</a></yt-reel-channel-bar-view-model>
                <video id="short"></video>
            </ytd-reel-video-renderer>`;
        const controller = await settle(load());
        const info = await controller.extractVideoInfo(1, 0);
        expect(info).toEqual({ videoId: 'CCCCCCCCCCC', channel: '@someone', genres: [] });
    });

    it('matches channel and genre rules case-insensitively', async () => {
        storage.channelSpeeds = { 'rick astley': 3 };
        setUrl('/watch?v=BBBBBBBBBBB');
        document.body.innerHTML = watchPage({
            id: 'BBBBBBBBBBB',
            genre: 'Music',
            author: 'Rick Astley',
        });
        await settle(load());
        expect(document.getElementById('main').playbackRate).toBe(3);
    });

    it('plays a disabled video at normal speed', async () => {
        storage.disabledVideoIds = { AAAAAAAAAAA: true };
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        await settle(load());
        expect(document.getElementById('main').playbackRate).toBe(1);
    });

    it('reapplies when settings change', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        const controller = await settle(load());
        storage.defaultSpeed = 1.8;
        storageListener({}, 'sync');
        await settle(controller);
        expect(document.getElementById('main').playbackRate).toBe(1.8);
    });

    it('answers the popup with fresh video info', async () => {
        setUrl('/watch?v=BBBBBBBBBBB');
        document.body.innerHTML = watchPage({
            id: 'BBBBBBBBBBB',
            genre: 'Music',
            author: 'Rick Astley',
        });
        await settle(load());
        await expect(ask('getGenreInfo')).resolves.toEqual({ genres: ['Music'] });
        await expect(ask('getChannelInfo')).resolves.toEqual({ channel: 'Rick Astley' });
        await expect(ask('ping')).resolves.toEqual({ status: 'ready' });
    });

    it('stops touching the page once the extension is reloaded', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        document.body.innerHTML = watchPage({
            id: 'AAAAAAAAAAA',
            genre: 'Education',
            author: 'Veritasium',
        });
        await settle(load());
        const video = document.getElementById('main');
        delete chrome.runtime.id; // context invalidated
        video.playbackRate = 1;
        video.dispatchEvent(new Event('loadstart'));
        expect(video.playbackRate).toBe(1);
    });

    it('only runs one controller when injected twice', async () => {
        setUrl('/watch?v=AAAAAAAAAAA');
        const first = load();
        jest.isolateModules(() => require('../src/content.js'));
        expect(window.__youtubeGoBrrr).toBe(first);
        expect(Controller).toBeInstanceOf(Function);
    });
});
