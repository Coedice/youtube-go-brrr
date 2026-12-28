/**
 * Player bar UI - a speed button in YouTube's own control bar, next to the
 * settings gear, that opens a panel styled like YouTube's settings menu.
 * From there the speed for this video, channel, genre and the default can be
 * changed, along with whether the tab closes when the video ends. To change
 * the speed of just this video, switch on its rule.
 *
 * Needs content.js to have created window.__youtubeGoBrrr first.
 */

const UI_IDS = {
    BUTTON: 'brrr-speed-button',
    PANEL: 'brrr-speed-panel',
};

// Rows in the panel, in the order rules win (video beats channel and so on)
const RULE_ROWS = [
    { kind: 'video', label: 'This video', key: STORAGE_KEYS.VIDEO_SPEEDS },
    { kind: 'channel', label: 'Channel', key: STORAGE_KEYS.CHANNEL_SPEEDS },
    { kind: 'genre', label: 'Genre', key: STORAGE_KEYS.GENRE_SPEEDS },
];

// Where the current speed came from
const SOURCE_LABELS = {
    video: 'From this video’s rule',
    channel: 'From the channel rule',
    genre: 'From the genre rule',
    default: 'From the default',
    disabled: 'Turned off for this video',
    shorts: 'Shorts always play at normal speed',
    manual: 'Changed in YouTube’s speed menu',
};

class PlayerSpeedUI {
    constructor(controller) {
        this.controller = controller;
        this.button = null;
        this.panel = null;
        this.settings = null;
        this.error = null;
        this.pending = false;

        this.onDocumentPointerDown = (e) => this.handleOutsideClick(e);
        this.onDocumentKeyDown = (e) => {
            if (e.key === 'Escape' && this.isOpen()) {
                e.stopPropagation();
                this.close();
                if (this.button) this.button.focus();
            }
        };

        controller.subscribe(() => this.update());
        chrome.storage.onChanged.addListener((changes, areaName) => {
            if (isSettingsArea(areaName) && this.isOpen()) this.loadSettings();
        });

        // YouTube builds and rebuilds the player controls as it likes, so keep
        // checking that the button is still there
        this.observer = new MutationObserver(() => this.scheduleEnsure());
        this.observer.observe(document.documentElement, { childList: true, subtree: true });
        this.ensureButton();
    }

    alive() {
        if (this.controller.isContextValid()) return true;
        // The extension was reloaded or updated: take our own elements away
        // (not a newer copy's) and stop watching the page
        this.observer.disconnect();
        this.close();
        if (this.button) this.button.remove();
        if (this.panel) this.panel.remove();
        this.button = null;
        this.panel = null;
        return false;
    }

    // Copies left behind by an earlier, orphaned version of this script
    removeStaleElements() {
        for (const id of [UI_IDS.BUTTON, UI_IDS.PANEL]) {
            for (const el of document.querySelectorAll(`#${id}`)) el.remove();
        }
        this.button = null;
        this.panel = null;
    }

    scheduleEnsure() {
        if (this.pending) return;
        this.pending = true;
        const run = () => {
            this.pending = false;
            this.ensureButton();
        };
        setTimeout(run, 0);
    }

    ensureButton() {
        if (!this.alive()) return;
        const player = document.querySelector(SELECTORS.PLAYER);
        const gear = player && player.querySelector(SELECTORS.PLAYER_SETTINGS_BUTTON);
        if (!gear) return;
        if (this.button && this.button.isConnected && player.contains(this.button)) return;

        this.removeStaleElements();

        this.button = document.createElement('button');
        this.button.id = UI_IDS.BUTTON;
        this.button.className = 'ytp-button brrr-speed-button';
        this.button.setAttribute('aria-haspopup', 'true');
        this.button.setAttribute('aria-expanded', 'false');
        this.button.setAttribute('aria-controls', UI_IDS.PANEL);
        this.button.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggle();
        });
        gear.parentElement.insertBefore(this.button, gear);
        this.update();
    }

    currentSpeed() {
        const video = document.querySelector(`${SELECTORS.PLAYER} video`);
        if (video && video.playbackRate) return video.playbackRate;
        return this.controller.effectiveSpeed() || NORMAL_SPEED;
    }

    sourceKey() {
        return this.controller.userSpeed !== null ? 'manual' : this.controller.source;
    }

    update() {
        if (!this.alive() || !this.button) return;
        const speed = formatSpeed(this.controller.effectiveSpeed() || this.currentSpeed());
        this.button.textContent = speed;
        const source = SOURCE_LABELS[this.sourceKey()];
        this.button.setAttribute(
            'aria-label',
            `Playback speed ${speed}${source ? `. ${source}` : ''}`
        );
        if (this.isOpen()) this.render();
    }

    isOpen() {
        return !!(this.panel && this.panel.isConnected && !this.panel.hidden);
    }

    async toggle() {
        if (this.isOpen()) this.close();
        else await this.open();
    }

    async open() {
        if (!this.alive() || !this.button) return;
        const player = this.button.closest(SELECTORS.PLAYER);
        if (!player) return;
        if (!this.panel || !this.panel.isConnected) {
            this.panel = document.createElement('div');
            this.panel.id = UI_IDS.PANEL;
            this.panel.className = 'brrr-panel';
            this.panel.setAttribute('role', 'dialog');
            this.panel.setAttribute('aria-label', 'YouTube Go Brrr speed');
            // Keep clicks and typing in the panel away from the player, which
            // would otherwise pause the video or treat keys as shortcuts
            for (const type of ['click', 'mousedown', 'pointerdown', 'dblclick', 'wheel']) {
                this.panel.addEventListener(type, (e) => e.stopPropagation());
            }
            for (const type of ['keydown', 'keyup', 'keypress']) {
                this.panel.addEventListener(type, (e) => {
                    if (e.key !== 'Escape') e.stopPropagation();
                });
            }
            player.appendChild(this.panel);
        }
        this.panel.hidden = false;
        this.button.setAttribute('aria-expanded', 'true');
        player.classList.add('brrr-panel-open');
        document.addEventListener('pointerdown', this.onDocumentPointerDown, true);
        document.addEventListener('keydown', this.onDocumentKeyDown, true);
        await this.loadSettings();
    }

    close() {
        if (this.panel) this.panel.hidden = true;
        if (this.button) {
            this.button.setAttribute('aria-expanded', 'false');
            const player = this.button.closest(SELECTORS.PLAYER);
            if (player) player.classList.remove('brrr-panel-open');
        }
        document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
        document.removeEventListener('keydown', this.onDocumentKeyDown, true);
    }

    handleOutsideClick(e) {
        if (!this.isOpen()) return;
        if (this.panel.contains(e.target) || (this.button && this.button.contains(e.target))) {
            return;
        }
        this.close();
    }

    async loadSettings() {
        this.settings = await this.controller.getSettings();
        if (this.isOpen()) this.render();
    }

    position() {
        const player = this.panel.parentElement;
        const bar = player.querySelector(SELECTORS.PLAYER_CHROME_BOTTOM);
        const playerRect = player.getBoundingClientRect();
        const buttonRect = this.button.getBoundingClientRect();
        const barTop = bar ? bar.getBoundingClientRect().top : buttonRect.top;
        if (!playerRect.height) return;
        const right = Math.max(PANEL_EDGE_GAP, playerRect.right - buttonRect.right);
        this.panel.style.right = `${right}px`;
        this.panel.style.bottom = `${playerRect.bottom - barTop + PANEL_EDGE_GAP}px`;
        this.panel.style.maxHeight = `${Math.max(0, barTop - playerRect.top - PANEL_EDGE_GAP * 2)}px`;
    }

    /**
     * The name a rule of this kind is stored under for the current video.
     */
    ruleName(kind) {
        const videoId = this.controller.getVideoId();
        if (kind === 'video') return videoId || null;
        const info = this.controller.info || {};
        // Info still describing the last video would put its rules here
        if (info.videoId !== videoId) return null;
        if (kind === 'channel') return info.channel || null;
        if (kind === 'genre') return (info.genres && info.genres[0]) || null;
        return null;
    }

    ruleDisplayName(kind) {
        if (kind === 'video') return document.title.replace(/ - YouTube$/, '') || 'This video';
        return this.ruleName(kind);
    }

    ruleSpeed(kind, key) {
        const rules = (this.settings && this.settings[key]) || {};
        if (kind === 'genre') {
            if (!this.ruleName('genre')) return undefined;
            // Several genres can match; the slowest wins, as in content.js
            let lowest;
            for (const genre of (this.controller.info && this.controller.info.genres) || []) {
                const speed = lookupRule(rules, genre);
                if (speed !== undefined && (lowest === undefined || speed < lowest)) lowest = speed;
            }
            return lowest;
        }
        const name = this.ruleName(kind);
        return kind === 'video' ? rules[name] || undefined : lookupRule(rules, name);
    }

    /**
     * The rule in use, worked out from the rules as saved, so it can never
     * disagree with the switches. Precedence: this video, then channel, then
     * genre, then the default.
     */
    activeKind() {
        const c = this.controller;
        if (c.userSpeed !== null) return 'manual';
        if (c.source === 'shorts' || c.source === 'disabled') return c.source;
        if (!this.settings) return c.source;
        return c.resolveSpeed(
            {
                videoId: this.ruleName('video'),
                channel: this.ruleName('channel'),
                genres: this.ruleName('genre') ? c.info.genres || [] : [],
            },
            this.settings
        ).source;
    }

    render() {
        if (!this.panel) return;
        const settings = this.settings;
        this.panel.textContent = '';
        if (!settings) return;
        const source = this.activeKind();
        if (this.error) {
            const err = el('div', 'brrr-error', this.error);
            err.setAttribute('role', 'alert');
            this.panel.append(err);
        }

        for (const row of RULE_ROWS) {
            const name = this.ruleName(row.kind);
            if (!name) continue;
            const ruleSpeed = this.ruleSpeed(row.kind, row.key);
            const on = ruleSpeed !== undefined;
            const item = el(
                'div',
                `brrr-row brrr-rule${source === row.kind ? ' brrr-active' : ''}`
            );
            item.dataset.kind = row.kind;
            const text = el('div', 'brrr-label');
            text.append(el('span', 'brrr-sub', row.label));
            const title = el('span', 'brrr-title', this.ruleDisplayName(row.kind));
            title.title = this.ruleDisplayName(row.kind);
            text.append(title);
            // A rule that's off shows (and switches on at) normal speed, not the
            // default or the current speed, so it doesn't move when another
            // rule changes
            const value = on ? ruleSpeed : NORMAL_SPEED;
            const stepper = this.stepper(
                value,
                (v) => this.saveRule(row.kind, row.key, name, v),
                `${row.label} speed`
            );
            if (!on) stepper.classList.add('brrr-off');
            item.append(
                text,
                stepper,
                this.toggleSwitch(on, `${row.label} rule`, (checked) =>
                    this.saveRule(row.kind, row.key, name, checked ? value : null)
                )
            );
            this.panel.append(item);
        }

        const def = el('div', `brrr-row brrr-rule${source === 'default' ? ' brrr-active' : ''}`);
        def.dataset.kind = 'default';
        const defText = el('div', 'brrr-label');
        defText.append(
            el('span', 'brrr-sub', 'Everything else'),
            el('span', 'brrr-title', 'Default')
        );
        def.append(
            defText,
            this.stepper(
                settings[STORAGE_KEYS.DEFAULT_SPEED],
                (v) => this.saveDefault(v),
                'Default speed'
            ),
            el('span', 'brrr-switch-spacer')
        );
        this.panel.append(def);

        // Close the tab when the video ends (see auto-close.js)
        const closeOn = settings[STORAGE_KEYS.CLOSE_TAB_ON_END] !== false;
        const closeRow = el('div', 'brrr-row brrr-rule brrr-option');
        closeRow.dataset.kind = 'close-tab';
        const closeText = el('div', 'brrr-label');
        closeText.append(
            el('span', 'brrr-sub', 'Unless it’s the last tab or more will play'),
            el('span', 'brrr-title', 'Close tab when the video ends')
        );
        closeRow.append(
            closeText,
            this.toggleSwitch(closeOn, 'Close tab when the video ends', (checked) =>
                this.saveOption(STORAGE_KEYS.CLOSE_TAB_ON_END, checked)
            )
        );
        this.panel.append(closeRow);

        this.position();
    }

    stepper(value, onChange, label) {
        const wrap = el('div', 'brrr-stepper');
        const minus = el('button', 'brrr-step', '−');
        minus.type = 'button';
        minus.setAttribute('aria-label', `${label} down`);
        const plus = el('button', 'brrr-step', '+');
        plus.type = 'button';
        plus.setAttribute('aria-label', `${label} up`);
        const input = document.createElement('input');
        input.className = 'brrr-input';
        input.type = 'text';
        input.inputMode = 'decimal';
        input.setAttribute('aria-label', label);
        input.value = formatSpeed(value);

        const commit = (next) => {
            const snapped = snapSpeed(next);
            if (Number.isNaN(snapped)) {
                input.value = formatSpeed(value);
                return;
            }
            input.value = formatSpeed(snapped);
            onChange(snapped);
        };
        minus.addEventListener('click', () => commit(parseSpeed(input.value) - SPEED_STEP));
        plus.addEventListener('click', () => commit(parseSpeed(input.value) + SPEED_STEP));
        input.addEventListener('change', () => commit(parseSpeed(input.value)));
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') input.blur();
        });
        input.addEventListener('focus', () => input.select());
        wrap.append(minus, input, plus);
        return wrap;
    }

    toggleSwitch(checked, label, onChange) {
        const sw = el('button', 'brrr-switch');
        sw.type = 'button';
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', String(checked));
        sw.setAttribute('aria-label', label);
        sw.addEventListener('click', () => onChange(!checked));
        return sw;
    }

    async saveRule(kind, key, name, speed) {
        if (!this.alive()) return;
        const settings = await this.controller.getSettings();
        const rules = { ...(settings[key] || {}) };
        if (kind === 'genre' && speed === null) {
            // Turn off every genre rule that matched, or one would still apply
            for (const genre of this.controller.info.genres || []) deleteRule(rules, genre);
        } else if (speed === null) {
            deleteRule(rules, name);
        } else {
            rules[kind === 'video' ? name : ruleKey(rules, name)] = speed;
        }
        await this.write({ [key]: rules });
    }

    async saveDefault(speed) {
        if (!this.alive()) return;
        await this.write({ [STORAGE_KEYS.DEFAULT_SPEED]: speed });
    }

    // A setting that isn't a speed rule: save it without re-applying rules,
    // which would drop a speed set by hand
    async saveOption(key, value) {
        if (!this.alive()) return;
        if (!(await this.save({ [key]: value }))) return;
        this.settings = { ...(this.settings || {}), [key]: value };
        if (this.isOpen()) this.render();
    }

    // Save, or show why Chrome refused, and put the switches back to what's
    // really stored
    async save(changes) {
        try {
            await writeSettings(changes);
            this.error = null;
            return true;
        } catch (e) {
            this.error = `Couldn’t save: ${e.message}`;
            await this.loadSettings();
            return false;
        }
    }

    async write(changes) {
        if (!(await this.save(changes))) return;
        this.settings = { ...(this.settings || {}), ...changes };
        // A rule just changed: it wins over a speed set by hand
        await this.controller.reapply();
        if (this.isOpen()) this.render();
    }
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function parseSpeed(text) {
    return parseFloat(String(text).replace(/[x×\s]/gi, ''));
}

function snapSpeed(value) {
    if (!Number.isFinite(value)) return NaN;
    const clamped = Math.min(Math.max(value, MIN_SPEED), MAX_SPEED);
    return Number((Math.round(clamped / SPEED_STEP) * SPEED_STEP).toFixed(2));
}

function formatSpeed(speed) {
    return `${Number(Number(speed).toFixed(2))}×`;
}

// The stored key for a rule, matched case-insensitively like content.js
function ruleKey(rules, name) {
    const existing = Object.keys(rules).find((k) => k.toLowerCase() === name.toLowerCase());
    return existing === undefined ? name : existing;
}

function lookupRule(rules, name) {
    if (!name || !rules) return undefined;
    const key = Object.keys(rules).find((k) => k.toLowerCase() === name.toLowerCase());
    return key === undefined ? undefined : rules[key];
}

function deleteRule(rules, name) {
    for (const k of Object.keys(rules)) {
        if (k.toLowerCase() === name.toLowerCase()) delete rules[k];
    }
}

if (window.__youtubeGoBrrr && window.__youtubeGoBrrr.isContextValid()) {
    if (
        !window.__youtubeGoBrrrUI ||
        window.__youtubeGoBrrrUI.controller !== window.__youtubeGoBrrr
    ) {
        window.__youtubeGoBrrrUI = new PlayerSpeedUI(window.__youtubeGoBrrr);
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { PlayerSpeedUI, snapSpeed, formatSpeed, parseSpeed };
}
