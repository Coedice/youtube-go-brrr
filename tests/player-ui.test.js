/**
 * Tests for the speed button and panel in YouTube's player control bar.
 */

const flush = () => new Promise((r) => setTimeout(r, 0));

async function settle() {
    for (let i = 0; i < 8; i++) await flush();
}

function page({ id, genre, author }) {
    const jsonLd = JSON.stringify({
        '@id': `https://www.youtube.com/watch?v=${id}`,
        genre,
        author,
    });
    return `
        <ytd-watch-flexy video-id="${id}">
            <ytd-watch-metadata><div id="owner"><ytd-channel-name><a href="/@x">${author}</a></ytd-channel-name></div></ytd-watch-metadata>
            <div id="movie_player" class="html5-video-player">
                <video id="main"></video>
                <div class="ytp-chrome-bottom"><div class="ytp-chrome-controls">
                    <div class="ytp-right-controls"><div class="ytp-right-controls-left">
                        <button class="ytp-button ytp-settings-button"></button>
                    </div></div>
                </div></div>
            </div>
        </ytd-watch-flexy>
        <player-microformat-renderer><script type="application/ld+json">${jsonLd}</script></player-microformat-renderer>`;
}

describe('PlayerSpeedUI', () => {
    let storage;
    let storageListeners;
    let localStore;
    let refuseLocal;
    let ui;
    let controller;

    function load() {
        delete window.__youtubeGoBrrr;
        delete window.__youtubeGoBrrrUI;
        jest.isolateModules(() => {
            require('../src/content.js');
            require('../src/player-ui.js');
        });
        controller = window.__youtubeGoBrrr;
        ui = window.__youtubeGoBrrrUI;
    }

    const button = () => document.getElementById('brrr-speed-button');
    const panel = () => document.getElementById('brrr-speed-panel');
    const row = (kind) => panel().querySelector(`.brrr-row[data-kind="${kind}"]`);
    const video = () => document.getElementById('main');

    beforeEach(() => {
        jest.resetModules();
        document.body.innerHTML = '';
        window.history.replaceState({}, '', '/watch?v=AAAAAAAAAAA');
        storage = {
            defaultSpeed: 2.3,
            genreSpeeds: { Music: 1 },
            channelSpeeds: {},
            videoSpeeds: {},
            disabledVideoIds: {},
        };
        localStore = {};
        refuseLocal = null;
        storageListeners = [];
        const pick = (store, keys) =>
            JSON.parse(
                JSON.stringify(
                    Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]]))
                )
            );
        global.chrome = {
            runtime: {
                id: 'test-extension',
                lastError: null,
                onMessage: { addListener: jest.fn() },
            },
            storage: {
                onChanged: { addListener: jest.fn((cb) => storageListeners.push(cb)) },
                sync: {
                    get: jest.fn((keys, cb) => cb(pick(storage, keys))),
                    set: jest.fn((changes, cb) => {
                        Object.assign(storage, changes);
                        if (cb) cb();
                        for (const l of storageListeners) l(changes, 'sync');
                    }),
                    remove: jest.fn((keys, cb) => {
                        for (const k of [].concat(keys)) delete storage[k];
                        if (cb) cb();
                    }),
                },
                // Per-video settings live here (no 8 KB per-item cap)
                local: {
                    get: jest.fn((keys, cb) => cb(pick(localStore, keys))),
                    set: jest.fn((changes, cb) => {
                        if (refuseLocal) {
                            chrome.runtime.lastError = { message: refuseLocal };
                            if (cb) cb();
                            chrome.runtime.lastError = null;
                            return;
                        }
                        Object.assign(localStore, changes);
                        if (cb) cb();
                        for (const l of storageListeners) l(changes, 'local');
                    }),
                },
            },
        };
        require('../src/constants.js');
        document.body.innerHTML = page({
            id: 'AAAAAAAAAAA',
            genre: 'Music',
            author: 'Rick Astley',
        });
    });

    afterEach(() => {
        delete chrome.runtime.id;
    });

    it('adds a speed button next to the settings gear showing the speed', async () => {
        load();
        await settle();
        const gear = document.querySelector('.ytp-settings-button');
        expect(button()).not.toBeNull();
        expect(button().nextElementSibling).toBe(gear);
        expect(button().textContent).toBe('1×');
        expect(button().getAttribute('aria-label')).toContain('From the genre rule');
    });

    it('puts the button back when YouTube rebuilds the controls', async () => {
        load();
        await settle();
        const controls = document.querySelector('.ytp-right-controls-left');
        controls.innerHTML = '<button class="ytp-button ytp-settings-button"></button>';
        await settle();
        expect(document.querySelectorAll('#brrr-speed-button')).toHaveLength(1);
        expect(controls.contains(button())).toBe(true);
    });

    it('opens a panel listing the video, channel, genre and default rules', async () => {
        load();
        await settle();
        button().click();
        await settle();
        expect(panel().hidden).toBe(false);
        expect(button().getAttribute('aria-expanded')).toBe('true');
        expect(row('channel').textContent).toContain('Rick Astley');
        expect(row('genre').textContent).toContain('Music');
        expect(row('genre').classList.contains('brrr-active')).toBe(true);
        expect(row('genre').querySelector('.brrr-switch').getAttribute('aria-checked')).toBe(
            'true'
        );
        expect(row('channel').querySelector('.brrr-switch').getAttribute('aria-checked')).toBe(
            'false'
        );
        expect(row('default').querySelector('.brrr-input').value).toBe('2.3×');
    });

    it('turning on a channel rule saves it and applies it', async () => {
        load();
        await settle();
        button().click();
        await settle();
        const input = row('channel').querySelector('.brrr-input');
        input.value = '1.5';
        input.dispatchEvent(new Event('change'));
        await settle();
        expect(storage.channelSpeeds).toEqual({ 'Rick Astley': 1.5 });
        expect(video().playbackRate).toBe(1.5);
        expect(button().textContent).toBe('1.5×');
        expect(row('channel').classList.contains('brrr-active')).toBe(true);

        row('channel').querySelector('.brrr-switch').click();
        await settle();
        expect(storage.channelSpeeds).toEqual({});
        expect(video().playbackRate).toBe(1);
    });

    it('rules that are off show 1× and stay put when another rule changes', async () => {
        load();
        await settle();
        button().click();
        await settle();
        const value = (kind) => row(kind).querySelector('.brrr-input').value;
        expect(value('video')).toBe('1×');
        expect(value('channel')).toBe('1×');

        row('channel').querySelector('.brrr-switch').click();
        await settle();
        expect(storage.channelSpeeds).toEqual({ 'Rick Astley': 1 });
        row('channel').querySelectorAll('.brrr-step')[1].click();
        await settle();
        row('channel').querySelectorAll('.brrr-step')[1].click();
        await settle();
        expect(value('channel')).toBe('1.2×');
        expect(video().playbackRate).toBe(1.2);
        expect(value('video')).toBe('1×');
    });

    it('switching on a rule while on the default drops straight to 1×', async () => {
        storage.genreSpeeds = {};
        load();
        await settle();
        expect(video().playbackRate).toBe(2.3);
        button().click();
        await settle();
        expect(row('default').classList.contains('brrr-active')).toBe(true);
        for (const kind of ['video', 'channel', 'genre']) {
            expect(row(kind).querySelector('.brrr-input').value).toBe('1×');
        }

        row('genre').querySelector('.brrr-switch').click();
        await settle();
        expect(storage.genreSpeeds).toEqual({ Music: 1 });
        expect(video().playbackRate).toBe(1);
        expect(button().textContent).toBe('1×');
        expect(row('genre').classList.contains('brrr-active')).toBe(true);
        expect(row('genre').querySelector('.brrr-switch').getAttribute('aria-checked')).toBe(
            'true'
        );
    });

    it('edits an existing rule under its stored spelling', async () => {
        storage.channelSpeeds = { 'rick astley': 1.2 };
        load();
        await settle();
        button().click();
        await settle();
        row('channel').querySelectorAll('.brrr-step')[1].click();
        await settle();
        expect(storage.channelSpeeds).toEqual({ 'rick astley': 1.3 });
    });

    it('turning off the genre rule removes every spelling of it', async () => {
        storage.genreSpeeds = { Music: 1, music: 1.1 };
        load();
        await settle();
        button().click();
        await settle();
        row('genre').querySelector('.brrr-switch').click();
        await settle();
        expect(storage.genreSpeeds).toEqual({});
        expect(video().playbackRate).toBe(2.3);
    });

    it('saves a rule for this video', async () => {
        load();
        await settle();
        button().click();
        await settle();
        row('video').querySelector('.brrr-switch').click();
        await settle();
        // Starts at 1× until adjusted
        expect(localStore.videoSpeeds).toEqual({ AAAAAAAAAAA: 1 });
        expect(video().playbackRate).toBe(1);
        row('video').querySelectorAll('.brrr-step')[1].click();
        await settle();
        expect(localStore.videoSpeeds).toEqual({ AAAAAAAAAAA: 1.1 });
        expect(video().playbackRate).toBe(1.1);
    });

    it('changes the default speed', async () => {
        load();
        await settle();
        button().click();
        await settle();
        const input = row('default').querySelector('.brrr-input');
        input.value = '3x';
        input.dispatchEvent(new Event('change'));
        await settle();
        expect(storage.defaultSpeed).toBe(3);
        // Music rule still wins for this video
        expect(video().playbackRate).toBe(1);
    });

    it('has no separate speed row: this video’s rule changes just this video', async () => {
        load();
        await settle();
        button().click();
        await settle();
        expect(panel().querySelector('.brrr-now')).toBeNull();
        expect(panel().textContent).not.toContain('Set by hand');
        row('video').querySelector('.brrr-switch').click();
        await settle();
        row('video').querySelectorAll('.brrr-step')[1].click();
        await settle();
        expect(localStore.videoSpeeds).toEqual({ AAAAAAAAAAA: 1.1 });
        expect(video().playbackRate).toBe(1.1);
        expect(button().textContent).toBe('1.1×');
        expect(row('video').classList.contains('brrr-active')).toBe(true);
    });

    it('this video’s rule wins over the channel, genre and default, even at 1×', async () => {
        storage.channelSpeeds = { 'Rick Astley': 2.4 };
        storage.genreSpeeds = { Music: 1.5 };
        storage.defaultSpeed = 2;
        load();
        await settle();
        button().click();
        await settle();
        expect(row('channel').classList.contains('brrr-active')).toBe(true);
        expect(video().playbackRate).toBe(2.4);
        row('video').querySelector('.brrr-switch').click();
        await settle();
        expect(localStore.videoSpeeds).toEqual({ AAAAAAAAAAA: 1 });
        expect(row('video').classList.contains('brrr-active')).toBe(true);
        expect(row('channel').classList.contains('brrr-active')).toBe(false);
        expect(video().playbackRate).toBe(1);
    });

    it('channel beats genre and genre beats the default', async () => {
        storage.genreSpeeds = { Music: 1.5 };
        storage.defaultSpeed = 2;
        load();
        await settle();
        button().click();
        await settle();
        expect(row('genre').classList.contains('brrr-active')).toBe(true);
        expect(video().playbackRate).toBe(1.5);
        row('channel').querySelector('.brrr-switch').click();
        await settle();
        expect(row('channel').classList.contains('brrr-active')).toBe(true);
        expect(video().playbackRate).toBe(1);
        storage.genreSpeeds = {};
        storage.channelSpeeds = {};
        chrome.storage.sync.set({ genreSpeeds: {}, channelSpeeds: {} });
        await settle();
        expect(row('default').classList.contains('brrr-active')).toBe(true);
        expect(video().playbackRate).toBe(2);
    });

    it('when Chrome refuses the save, says so and leaves the switch off', async () => {
        storage.channelSpeeds = { 'Rick Astley': 2.4 };
        refuseLocal = 'QUOTA_BYTES quota exceeded';
        load();
        await settle();
        button().click();
        await settle();
        row('video').querySelector('.brrr-switch').click();
        await settle();
        expect(panel().querySelector('.brrr-error').textContent).toContain(
            'QUOTA_BYTES quota exceeded'
        );
        expect(row('video').querySelector('.brrr-switch').getAttribute('aria-checked')).toBe(
            'false'
        );
        expect(row('channel').classList.contains('brrr-active')).toBe(true);
        expect(video().playbackRate).toBe(2.4);
    });

    it('right after moving to another video, its rule is saved under the new video', async () => {
        storage.channelSpeeds = { 'Rick Astley': 2.4 };
        load();
        await settle();
        // YouTube has moved on, but its metadata still describes the old video,
        // so the lookup keeps retrying
        window.history.replaceState({}, '', '/watch?v=BBBBBBBBBBB');
        document.dispatchEvent(new Event('yt-navigate-finish'));
        await settle();
        button().click();
        await settle();
        expect(row('channel')).toBeNull();
        row('video').querySelector('.brrr-switch').click();
        await settle();
        expect(localStore.videoSpeeds).toEqual({ BBBBBBBBBBB: 1 });
        expect(row('video').classList.contains('brrr-active')).toBe(true);
    });

    it('clamps and rounds typed speeds', async () => {
        storage.videoSpeeds = { AAAAAAAAAAA: 1 };
        load();
        await settle();
        button().click();
        await settle();
        // The panel re-renders after each change, so look the input up again
        const input = () => row('video').querySelector('.brrr-input');
        input().value = '99';
        input().dispatchEvent(new Event('change'));
        await settle();
        expect(video().playbackRate).toBe(MAX_SPEED);
        input().value = '1.234';
        input().dispatchEvent(new Event('change'));
        await settle();
        expect(video().playbackRate).toBe(1.2);
        input().value = 'abc';
        input().dispatchEvent(new Event('change'));
        await settle();
        expect(video().playbackRate).toBe(1.2);
        expect(input().value).toBe('1.2×');
    });

    it('follows speed changes made with YouTube’s own controls', async () => {
        load();
        await settle();
        // A video that has loaded, outside the load window
        controller.loadWindowUntil = 0;
        Object.defineProperty(video(), 'readyState', { value: 4 });
        video().playbackRate = 1.75;
        video().dispatchEvent(new Event('ratechange'));
        expect(button().textContent).toBe('1.75×');
    });

    it('keeps clicks and keys in the panel away from the player', async () => {
        load();
        await settle();
        const player = document.getElementById('movie_player');
        const onPlayer = jest.fn();
        player.addEventListener('click', onPlayer);
        player.addEventListener('keydown', onPlayer);
        button().click();
        await settle();
        row('default').querySelector('.brrr-input').click();
        row('default')
            .querySelector('.brrr-input')
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
        expect(onPlayer).not.toHaveBeenCalled();
    });

    it('closes on Escape and on a click outside', async () => {
        load();
        await settle();
        button().click();
        await settle();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(panel().hidden).toBe(true);

        button().click();
        await settle();
        expect(panel().hidden).toBe(false);
        document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(panel().hidden).toBe(true);
        expect(button().getAttribute('aria-expanded')).toBe('false');
    });

    it('removes itself once the extension is reloaded', async () => {
        load();
        await settle();
        delete chrome.runtime.id;
        ui.scheduleEnsure();
        await settle();
        expect(button()).toBeNull();
    });

    it('does nothing on pages without the player', async () => {
        document.body.innerHTML = '<div id="contents"></div>';
        window.history.replaceState({}, '', '/');
        load();
        await settle();
        expect(button()).toBeNull();
    });

    describe('close tab when the video ends', () => {
        const closeSwitch = () => row('close-tab').querySelector('[role="switch"]');

        async function openPanel() {
            load();
            await settle();
            button().click();
            await settle();
        }

        it('shows the setting on, by default', async () => {
            await openPanel();
            expect(row('close-tab').textContent).toContain('Close tab when the video ends');
            expect(closeSwitch().getAttribute('aria-checked')).toBe('true');
        });

        it('turns it off and on without touching a speed set by hand', async () => {
            await openPanel();
            controller.setManualSpeed(1.5);
            closeSwitch().click();
            await settle();
            expect(storage.closeTabOnEnd).toBe(false);
            expect(closeSwitch().getAttribute('aria-checked')).toBe('false');
            expect(controller.userSpeed).toBe(1.5);

            closeSwitch().click();
            await settle();
            expect(storage.closeTabOnEnd).toBe(true);
        });

        it('shows a stored off setting as off', async () => {
            storage.closeTabOnEnd = false;
            await openPanel();
            expect(closeSwitch().getAttribute('aria-checked')).toBe('false');
        });
    });
});

describe('Per-video settings storage', () => {
    let sync;
    let local;
    let listeners;

    function setup({ refuse = null } = {}) {
        jest.resetModules();
        listeners = [];
        const pick = (store, keys) =>
            JSON.parse(
                JSON.stringify(
                    Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]]))
                )
            );
        global.chrome = {
            runtime: { id: 'x', lastError: null },
            storage: {
                onChanged: { addListener: (cb) => listeners.push(cb) },
                sync: {
                    get: jest.fn((keys, cb) => cb(pick(sync, keys))),
                    set: jest.fn((c, cb) => {
                        // Chrome's real per-item cap for storage.sync
                        const tooBig = Object.entries(c).some(
                            ([k, v]) => (k + JSON.stringify(v)).length > 8192
                        );
                        if (tooBig)
                            chrome.runtime.lastError = {
                                message: 'Resource::kQuotaBytesPerItem quota exceeded',
                            };
                        else Object.assign(sync, c);
                        if (cb) cb();
                        chrome.runtime.lastError = null;
                    }),
                    remove: jest.fn((keys, cb) => {
                        for (const k of [].concat(keys)) delete sync[k];
                        if (cb) cb();
                    }),
                },
                local: {
                    get: jest.fn((keys, cb) => cb(pick(local, keys))),
                    set: jest.fn((c, cb) => {
                        if (refuse) chrome.runtime.lastError = { message: refuse };
                        else Object.assign(local, c);
                        if (cb) cb();
                        chrome.runtime.lastError = null;
                    }),
                },
            },
        };
        require('../src/constants.js');
    }

    const settle = async () => {
        for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    };
    const read = () => new Promise((resolve) => readSettings(resolve));

    function manyRules(n) {
        const rules = {};
        for (let i = 0; i < n; i++) rules[`v${String(i).padStart(10, '0')}`] = 1.5;
        return rules;
    }

    it('moves rules saved in sync by older versions to local, keeping newer local ones', async () => {
        sync = {
            defaultSpeed: 2,
            videoSpeeds: { OLD00000001: 1.2, BOTH0000001: 1.3 },
            disabledVideoIds: { OFF00000001: true },
        };
        local = { videoSpeeds: { BOTH0000001: 1.9, NEW00000001: 1.1 } };
        setup();
        const settings = await read();
        expect(settings.videoSpeeds).toEqual({
            OLD00000001: 1.2,
            BOTH0000001: 1.9,
            NEW00000001: 1.1,
        });
        expect(settings.disabledVideoIds).toEqual({ OFF00000001: true });
        await settle();
        expect(local.videoSpeeds).toEqual({ OLD00000001: 1.2, BOTH0000001: 1.9, NEW00000001: 1.1 });
        expect(local.disabledVideoIds).toEqual({ OFF00000001: true });
        expect(sync.videoSpeeds).toBeUndefined();
        expect(sync.disabledVideoIds).toBeUndefined();
        expect(sync.defaultSpeed).toBe(2);
    });

    it('saves hundreds of video rules, which sync refuses past 8 KB', async () => {
        sync = {};
        local = {};
        setup();
        const rules = manyRules(2000);
        // What used to happen: sync refuses, silently
        await expect(
            new Promise((resolve, reject) =>
                chrome.storage.sync.set({ videoSpeeds: rules }, () =>
                    chrome.runtime.lastError ? reject() : resolve()
                )
            )
        ).rejects.toBeUndefined();
        await writeSettings({ videoSpeeds: rules, defaultSpeed: 1.8 });
        expect(Object.keys(local.videoSpeeds)).toHaveLength(2000);
        expect(sync.defaultSpeed).toBe(1.8);
        expect(sync.videoSpeeds).toBeUndefined();
    });

    it('a refused save rejects with Chrome’s reason', async () => {
        sync = {};
        local = {};
        setup({ refuse: 'QUOTA_BYTES quota exceeded' });
        await expect(writeSettings({ videoSpeeds: { A: 1 } })).rejects.toThrow(
            'QUOTA_BYTES quota exceeded'
        );
    });
});
