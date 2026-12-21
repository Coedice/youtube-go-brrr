/**
 * Popup script - handles UI interactions and settings management
 */

console.log('YouTube Go Brrr popup: Script loaded');

class PopupManager {
    constructor() {
        console.log('YouTube Go Brrr popup: Constructor called');
        this.defaultSpeedInput = document.getElementById('default-speed');
        // Genre elements
        this.currentGenreContainer = document.getElementById('current-genre-container');
        this.currentGenreName = document.getElementById('current-genre-name');
        this.genreRuleToggle = document.getElementById('genre-rule-toggle');
        this.currentGenreSpeed = document.getElementById('current-genre-speed');
        this.deleteGenreRuleBtn = document.getElementById('delete-genre-rule-btn');
        this.noGenreInfo = document.getElementById('no-genre-info');

        // Channel elements
        this.currentChannelContainer = document.getElementById('current-channel-container');
        this.currentChannelName = document.getElementById('current-channel-name');
        this.channelRuleToggle = document.getElementById('channel-rule-toggle');
        this.currentChannelSpeed = document.getElementById('current-channel-speed');
        this.deleteChannelRuleBtn = document.getElementById('delete-channel-rule-btn');
        this.noChannelInfo = document.getElementById('no-channel-info');

        this.currentGenre = null;
        this.currentGenres = [];
        this.currentChannel = null;
        this.currentVideoId = null;

        // Video elements
        this.currentVideoContainer = document.getElementById('current-video-container');
        this.currentVideoName = document.getElementById('current-video-name');
        this.videoRuleToggle = document.getElementById('video-rule-toggle');
        this.currentVideoSpeed = document.getElementById('current-video-speed');
        this.deleteVideoRuleBtn = document.getElementById('delete-video-rule-btn');
        this.noVideoInfo = document.getElementById('no-video-info');

        console.log(
            'YouTube Go Brrr popup: Elements loaded, videoSpeedToggle:',
            this.videoSpeedToggle,
            'videoSpeedControl:',
            this.videoSpeedControl
        );

        this.init();
    }

    async init() {
        console.log('YouTube Go Brrr popup: init() called');
        this.attachEventListeners();
        await this.loadSettings();
        await this.loadCurrentVideoInfo();
        console.log('YouTube Go Brrr popup: init() completed');
    }

    attachEventListeners() {
        console.log('YouTube Go Brrr popup: Attaching event listeners');

        this.defaultSpeedInput.addEventListener('change', () => this.handleSaveDefault());

        // Genre rule event listeners
        this.genreRuleToggle.addEventListener('change', () => this.handleGenreToggle());
        this.currentGenreSpeed.addEventListener('change', () => this.handleGenreSpeedChange());

        // Channel rule event listeners
        this.channelRuleToggle.addEventListener('change', () => this.handleChannelToggle());
        this.currentChannelSpeed.addEventListener('change', () => this.handleChannelSpeedChange());

        // Video rule event listeners
        this.videoRuleToggle.addEventListener('change', () => this.handleVideoToggle());
        this.currentVideoSpeed.addEventListener('change', () => this.handleVideoSpeedChange());

        // Allow Enter key for speed inputs
        if (this.currentChannelSpeed) {
            this.currentChannelSpeed.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    this.handleChannelSpeedChange();
                }
            });
        }
    }

    async loadSettings() {
        const settings = await this.getStorageSettings();

        // Load default speed
        this.defaultSpeedInput.value = this.snapSpeed(settings[STORAGE_KEYS.DEFAULT_SPEED]);
    }

    async getStorageSettings() {
        return new Promise((resolve) => {
            const defaultSettings = {};
            defaultSettings[STORAGE_KEYS.DEFAULT_SPEED] = DEFAULT_SPEED;
            defaultSettings[STORAGE_KEYS.GENRE_SPEEDS] = DEFAULT_GENRE_SPEEDS;
            defaultSettings[STORAGE_KEYS.CHANNEL_SPEEDS] = DEFAULT_CHANNEL_SPEEDS;
            defaultSettings[STORAGE_KEYS.VIDEO_SPEEDS] = DEFAULT_VIDEO_SPEEDS;
            defaultSettings[STORAGE_KEYS.DISABLED_VIDEO_IDS] = DEFAULT_DISABLED_VIDEO_IDS;

            chrome.storage.sync.get(defaultSettings, resolve);
        });
    }

    async saveStorageSettings(settings) {
        return new Promise((resolve, reject) => {
            chrome.storage.sync.set(settings, () => {
                if (chrome.runtime.lastError) {
                    reject(chrome.runtime.lastError);
                } else {
                    resolve();
                }
            });
        });
    }

    async handleSaveDefault() {
        const speed = this.snapSpeed(parseFloat(this.defaultSpeedInput.value));

        if (isNaN(speed) || speed < MIN_SPEED || speed > MAX_SPEED) {
            return;
        }

        try {
            const settings = await this.getStorageSettings();
            settings[STORAGE_KEYS.DEFAULT_SPEED] = speed;
            this.defaultSpeedInput.value = speed;
            await this.saveStorageSettings(settings);

            await this.notifyContentScript();
        } catch (error) {
            console.error('Error saving default speed:', error);
        }
    }

    async handleDeleteChannel(channel) {
        try {
            const settings = await this.getStorageSettings();
            delete settings[STORAGE_KEYS.CHANNEL_SPEEDS][channel];
            await this.saveStorageSettings(settings);
            this.renderChannels(settings[STORAGE_KEYS.CHANNEL_SPEEDS]);
        } catch (error) {
            console.error('Error deleting channel rule:', error);
        }
    }

    async handleGenreToggle() {
        await this.handleRuleToggle('genre', {
            identifier: this.currentGenres?.length > 0 ? this.currentGenres[0] : null,
            toggle: this.genreRuleToggle,
            speedInput: this.currentGenreSpeed,
            speedContainer: document.getElementById('current-genre-speed').parentElement,
            settingsKey: 'genreSpeeds',
        });
    }

    async handleGenreSpeedChange() {
        await this.handleSpeedChange('genre', {
            identifier: this.currentGenres?.length > 0 ? this.currentGenres[0] : null,
            toggle: this.genreRuleToggle,
            speedInput: this.currentGenreSpeed,
            settingsKey: 'genreSpeeds',
        });
    }

    async handleChannelToggle() {
        await this.handleRuleToggle('channel', {
            identifier: this.currentChannel,
            toggle: this.channelRuleToggle,
            speedInput: this.currentChannelSpeed,
            speedContainer: document.getElementById('current-channel-speed').parentElement,
            settingsKey: 'channelSpeeds',
        });
    }

    async handleChannelSpeedChange() {
        await this.handleSpeedChange('channel', {
            identifier: this.currentChannel,
            toggle: this.channelRuleToggle,
            speedInput: this.currentChannelSpeed,
            settingsKey: 'channelSpeeds',
        });
    }

    async handleRuleToggle(type, { identifier, toggle, speedInput, speedContainer, settingsKey }) {
        if (!identifier) return;

        if (toggle.checked) {
            this.setSpeedInputVisibility(speedContainer, true);

            const speed = this.snapSpeed(parseFloat(speedInput.value));
            if (isNaN(speed) || speed < MIN_SPEED || speed > MAX_SPEED) {
                toggle.checked = false;
                this.setSpeedInputVisibility(speedContainer, false);
                return;
            }

            try {
                const settings = await this.getStorageSettings();
                if (type === 'video' && !settings[settingsKey]) {
                    settings[settingsKey] = {};
                }
                settings[settingsKey][this.ruleKey(settings[settingsKey], identifier)] = speed;
                await this.saveStorageSettings(settings);
                await this.notifyContentScript();
            } catch (error) {
                console.error('Error handling speed change:', error);
            }
        } else {
            this.setSpeedInputVisibility(speedContainer, false);

            try {
                const settings = await this.getStorageSettings();
                if (settings[settingsKey]) {
                    // Remove every spelling of this rule, e.g. "Film & animation"
                    // saved by older versions alongside "Film & Animation"
                    for (const key of Object.keys(settings[settingsKey])) {
                        if (key.toLowerCase() === identifier.toLowerCase()) {
                            delete settings[settingsKey][key];
                        }
                    }
                }
                await this.saveStorageSettings(settings);
                await this.notifyContentScript();
            } catch (error) {
                console.error('Error handling speed change:', error);
            }
        }
    }

    async handleSpeedChange(type, { identifier, toggle, speedInput, settingsKey }) {
        if (!toggle.checked || !identifier) return;

        const speed = this.snapSpeed(parseFloat(speedInput.value));
        if (isNaN(speed) || speed < MIN_SPEED || speed > MAX_SPEED) {
            return;
        }

        try {
            const settings = await this.getStorageSettings();
            if (type === 'video' && !settings[settingsKey]) {
                settings[settingsKey] = {};
            }
            settings[settingsKey][this.ruleKey(settings[settingsKey], identifier)] = speed;
            await this.saveStorageSettings(settings);
            await this.notifyContentScript();
        } catch (error) {
            console.error('Error handling rule toggle:', error);
        }
    }

    async notifyContentScript() {
        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tab && tab.id) {
                chrome.tabs.sendMessage(tab.id, { action: MESSAGE_ACTIONS.REAPPLY_SPEED });
            }
        } catch (error) {
            console.error('Error notifying content script:', error);
        }
    }

    setSpeedInputVisibility(speedContainer, visible) {
        speedContainer.style.display = visible ? 'flex' : 'none';
    }

    async loadCurrentVideoInfo() {
        console.log('YouTube Go Brrr popup: loadCurrentVideoInfo() called');

        if (!chrome.tabs || !chrome.tabs.query) {
            console.log('YouTube Go Brrr popup: chrome.tabs unavailable for video info');
            return;
        }

        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            console.log('YouTube Go Brrr popup: Active tab:', tab);

            if (!tab || !tab.id) {
                console.log('YouTube Go Brrr popup: No active tab or tab ID');
                return;
            }

            if (!tab.url) {
                console.log('YouTube Go Brrr popup: No tab URL');
                return;
            }

            if (!tab.url.includes('youtube.com')) {
                console.log('YouTube Go Brrr popup: Not on YouTube, URL:', tab.url);
                return;
            }

            console.log('YouTube Go Brrr popup: On YouTube, tab ID:', tab.id);

            // First, let's check if content script is loaded by pinging it
            let contentScriptLoaded = false;
            try {
                const pingResponse = await new Promise((resolve) => {
                    chrome.tabs.sendMessage(tab.id, { action: MESSAGE_ACTIONS.PING }, (res) => {
                        if (chrome.runtime.lastError) {
                            console.log(
                                'YouTube Go Brrr popup: Content script not loaded:',
                                chrome.runtime.lastError.message
                            );
                            resolve(null);
                        } else {
                            resolve(res);
                        }
                    });
                });
                contentScriptLoaded = !!pingResponse;
            } catch (error) {
                console.log('YouTube Go Brrr popup: Error checking content script:', error);
            }

            if (!contentScriptLoaded) {
                console.log(
                    'YouTube Go Brrr popup: Content script not loaded, attempting to inject...'
                );
                // Try to inject content script manually
                try {
                    await chrome.scripting.insertCSS({
                        target: { tabId: tab.id },
                        files: ['src/player-ui.css'],
                    });
                    await chrome.scripting.executeScript({
                        target: { tabId: tab.id },
                        files: ['src/constants.js', 'src/content.js', 'src/player-ui.js'],
                    });
                    console.log('YouTube Go Brrr popup: Content script injected successfully');
                    // Wait a bit for script to initialize
                    await new Promise((resolve) =>
                        setTimeout(resolve, CONTENT_SCRIPT_INJECTION_WAIT)
                    );
                } catch (error) {
                    console.log('YouTube Go Brrr popup: Failed to inject content script:', error);
                    // Show no info states since we can't get data
                    this.currentGenreContainer.style.display = 'none';
                    this.noGenreInfo.style.display = 'block';
                    this.currentChannelContainer.style.display = 'none';
                    this.noChannelInfo.style.display = 'block';
                    return;
                }
            }

            // Get genre, channel, and video info
            console.log('YouTube Go Brrr popup: Sending messages to content script...');
            const [genreResponse, channelResponse, videoResponse] = await Promise.all([
                new Promise((resolve) => {
                    console.log('YouTube Go Brrr popup: Sending getGenreInfo to tab', tab.id);
                    chrome.tabs.sendMessage(
                        tab.id,
                        { action: MESSAGE_ACTIONS.GET_GENRE_INFO },
                        (res) => {
                            if (chrome.runtime.lastError) {
                                console.log(
                                    'YouTube Go Brrr popup: getGenreInfo error:',
                                    chrome.runtime.lastError.message
                                );
                                resolve(null);
                            } else {
                                console.log('YouTube Go Brrr popup: getGenreInfo response:', res);
                                resolve(res);
                            }
                        }
                    );
                }),
                new Promise((resolve) => {
                    console.log('YouTube Go Brrr popup: Sending getChannelInfo to tab', tab.id);
                    chrome.tabs.sendMessage(
                        tab.id,
                        { action: MESSAGE_ACTIONS.GET_CHANNEL_INFO },
                        (res) => {
                            if (chrome.runtime.lastError) {
                                console.log(
                                    'YouTube Go Brrr popup: getChannelInfo error:',
                                    chrome.runtime.lastError.message
                                );
                                resolve(null);
                            } else {
                                console.log('YouTube Go Brrr popup: getChannelInfo response:', res);
                                resolve(res);
                            }
                        }
                    );
                }),
                new Promise((resolve) => {
                    console.log('YouTube Go Brrr popup: Sending getVideoInfo to tab', tab.id);
                    chrome.tabs.sendMessage(
                        tab.id,
                        { action: MESSAGE_ACTIONS.GET_VIDEO_INFO },
                        (res) => {
                            if (chrome.runtime.lastError) {
                                console.log(
                                    'YouTube Go Brrr popup: getVideoInfo error:',
                                    chrome.runtime.lastError.message
                                );
                                resolve(null);
                            } else {
                                console.log('YouTube Go Brrr popup: getVideoInfo response:', res);
                                resolve(res);
                            }
                        }
                    );
                }),
            ]);

            console.log('YouTube Go Brrr popup: Genre response:', genreResponse);
            console.log('YouTube Go Brrr popup: Channel response:', channelResponse);
            console.log('YouTube Go Brrr popup: Video response:', videoResponse);

            // Load current settings
            const settings = await this.getStorageSettings();

            // Extract video ID from response
            if (videoResponse && videoResponse.videoId) {
                this.currentVideoId = videoResponse.videoId;
                console.log('YouTube Go Brrr popup: Got video ID:', this.currentVideoId);
            } else {
                console.log('YouTube Go Brrr popup: No video ID in response:', videoResponse);
            }

            // Handle genre info
            if (genreResponse && genreResponse.genres && genreResponse.genres.length > 0) {
                // Store all genres and display them
                this.currentGenres = genreResponse.genres;

                // Format genres for display (capitalize first letter)
                const displayGenres = this.currentGenres.join(', ');

                this.currentGenreName.textContent = displayGenres;
                this.currentGenreContainer.style.display = 'block';
                this.noGenreInfo.style.display = 'none';
                console.log('YouTube Go Brrr popup: Set genres:', this.currentGenres);

                // Check if any genre has a rule - find the lowest speed among matched genres
                let lowestSpeed = null;
                let matchedGenres = [];

                for (const genre of this.currentGenres) {
                    const genreRule =
                        settings[STORAGE_KEYS.GENRE_SPEEDS][
                            this.ruleKey(settings[STORAGE_KEYS.GENRE_SPEEDS], genre)
                        ];
                    if (genreRule !== undefined) {
                        matchedGenres.push(genre);
                        if (lowestSpeed === null || genreRule < lowestSpeed) {
                            lowestSpeed = genreRule;
                        }
                    }
                }

                if (lowestSpeed !== null) {
                    this.genreRuleToggle.checked = true;
                    this.currentGenreSpeed.value = this.snapSpeed(lowestSpeed);
                    this.setSpeedInputVisibility(
                        document.getElementById('current-genre-speed').parentElement,
                        true
                    );
                    console.log(
                        'YouTube Go Brrr popup: Found genre rules for:',
                        matchedGenres,
                        'using lowest speed:',
                        lowestSpeed
                    );
                } else {
                    this.genreRuleToggle.checked = false;
                    this.setSpeedInputVisibility(
                        document.getElementById('current-genre-speed').parentElement,
                        false
                    );
                    console.log('YouTube Go Brrr popup: No genre rules found');
                }
            } else {
                this.currentGenreContainer.style.display = 'none';
                this.noGenreInfo.style.display = 'block';
                console.log('YouTube Go Brrr popup: No genre info available');
            }

            // Handle channel info
            if (channelResponse && channelResponse.channel) {
                this.currentChannel = channelResponse.channel.trim();
                this.currentChannelName.textContent = this.currentChannel;
                this.currentChannelContainer.style.display = 'block';
                this.noChannelInfo.style.display = 'none';
                console.log('YouTube Go Brrr popup: Set channel:', this.currentChannel);

                // Check if channel rule exists
                const channelRule =
                    settings[STORAGE_KEYS.CHANNEL_SPEEDS][
                        this.ruleKey(settings[STORAGE_KEYS.CHANNEL_SPEEDS], this.currentChannel)
                    ];
                if (channelRule !== undefined) {
                    this.channelRuleToggle.checked = true;
                    this.currentChannelSpeed.value = this.snapSpeed(channelRule);
                    this.setSpeedInputVisibility(
                        document.getElementById('current-channel-speed').parentElement,
                        true
                    );
                    console.log('YouTube Go Brrr popup: Found existing channel rule:', channelRule);
                } else {
                    this.channelRuleToggle.checked = false;
                    this.setSpeedInputVisibility(
                        document.getElementById('current-channel-speed').parentElement,
                        false
                    );
                    console.log('YouTube Go Brrr popup: No existing channel rule');
                }
            } else {
                this.currentChannelContainer.style.display = 'none';
                this.noChannelInfo.style.display = 'block';
                console.log('YouTube Go Brrr popup: No channel info available');
            }

            // Handle video-specific rule
            if (this.currentVideoId) {
                this.currentVideoName.textContent = `Video ID ${this.currentVideoId.slice(-VIDEO_ID_DISPLAY_LENGTH)}`;
                this.currentVideoContainer.style.display = 'block';
                this.noVideoInfo.style.display = 'none';

                // Check if video rule exists (highest priority)
                const videoRule =
                    settings[STORAGE_KEYS.VIDEO_SPEEDS] &&
                    settings[STORAGE_KEYS.VIDEO_SPEEDS][this.currentVideoId];
                if (videoRule !== undefined) {
                    this.videoRuleToggle.checked = true;
                    this.currentVideoSpeed.value = this.snapSpeed(videoRule);
                    this.setSpeedInputVisibility(
                        document.getElementById('current-video-speed').parentElement,
                        true
                    );
                    console.log('YouTube Go Brrr popup: Found existing video rule:', videoRule);
                } else {
                    this.videoRuleToggle.checked = false;
                    this.setSpeedInputVisibility(
                        document.getElementById('current-video-speed').parentElement,
                        false
                    );
                    console.log('YouTube Go Brrr popup: No existing video rule');
                }
            } else {
                this.currentVideoContainer.style.display = 'none';
                this.noVideoInfo.style.display = 'block';
                console.log(
                    'YouTube Go Brrr popup: No video info available. VideoResponse was:',
                    videoResponse
                );
            }
        } catch (error) {
            console.log('YouTube Go Brrr popup: loadCurrentVideoInfo error', error);
        }
    }

    async handleToggleVideoSpeed() {
        console.log('YouTube Go Brrr popup: Toggle clicked, currentVideoId:', this.currentVideoId);

        if (!this.currentVideoId) {
            console.log('YouTube Go Brrr popup: No currentVideoId, aborting toggle');
            return;
        }

        try {
            const settings = await this.getStorageSettings();
            console.log('YouTube Go Brrr popup: Current settings:', settings);

            // Ensure disabledVideoIds exists
            if (!settings[STORAGE_KEYS.DISABLED_VIDEO_IDS]) {
                settings[STORAGE_KEYS.DISABLED_VIDEO_IDS] = {};
            }

            const isCurrentlyDisabled =
                !!settings[STORAGE_KEYS.DISABLED_VIDEO_IDS][this.currentVideoId];
            console.log('YouTube Go Brrr popup: Video currently disabled:', isCurrentlyDisabled);
            console.log('YouTube Go Brrr popup: Toggle checked:', this.videoSpeedToggle.checked);

            // If toggle is ON, speed should be ENABLED (disabled = false)
            // If toggle is OFF, speed should be DISABLED (disabled = true)
            if (this.videoSpeedToggle.checked) {
                delete settings[STORAGE_KEYS.DISABLED_VIDEO_IDS][this.currentVideoId];
                console.log('YouTube Go Brrr popup: Enabling speed for video');
            } else {
                settings[STORAGE_KEYS.DISABLED_VIDEO_IDS][this.currentVideoId] = true;
                console.log('YouTube Go Brrr popup: Disabling speed for video');
            }

            await this.saveStorageSettings(settings);
            console.log('YouTube Go Brrr popup: Settings saved');

            // Send message to content script to reapply speed immediately
            // Include the new disabled state so content script doesn't have to read from storage
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tab && tab.id) {
                const newDisabledState =
                    !!settings[STORAGE_KEYS.DISABLED_VIDEO_IDS][this.currentVideoId];
                console.log(
                    'YouTube Go Brrr popup: Sending reapplySpeed message to tab:',
                    tab.id,
                    'disabled:',
                    newDisabledState
                );
                chrome.tabs.sendMessage(
                    tab.id,
                    { action: MESSAGE_ACTIONS.REAPPLY_SPEED, isDisabled: newDisabledState },
                    () => {
                        if (chrome.runtime.lastError) {
                            console.log(
                                'YouTube Go Brrr popup: sendMessage error (reapplySpeed)',
                                chrome.runtime.lastError.message
                            );
                        } else {
                            console.log(
                                'YouTube Go Brrr popup: reapplySpeed message sent successfully'
                            );
                        }
                    }
                );
            }
        } catch (error) {
            console.error('YouTube Go Brrr popup: Error toggling video speed', error);
            // Revert the toggle on error
            this.videoSpeedToggle.checked = !this.videoSpeedToggle.checked;
        }
    }

    async handleVideoToggle() {
        await this.handleRuleToggle('video', {
            identifier: this.currentVideoId,
            toggle: this.videoRuleToggle,
            speedInput: this.currentVideoSpeed,
            speedContainer: document.getElementById('current-video-speed').parentElement,
            settingsKey: 'videoSpeeds',
        });
    }

    async handleVideoSpeedChange() {
        await this.handleSpeedChange('video', {
            identifier: this.currentVideoId,
            toggle: this.videoRuleToggle,
            speedInput: this.currentVideoSpeed,
            settingsKey: 'videoSpeeds',
        });
    }

    showStatus(message, type) {
        this.statusMessage.textContent = message;
        this.statusMessage.className = `status-message ${type}`;

        setTimeout(() => {
            this.statusMessage.className = 'status-message';
        }, STATUS_MESSAGE_TIMEOUT);
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    /**
     * The stored key for a rule, matched case-insensitively like the content
     * script does, so the popup shows and edits the rule that is in effect.
     */
    ruleKey(rules, name) {
        const existing = Object.keys(rules || {}).find(
            (key) => key.toLowerCase() === name.toLowerCase()
        );
        return existing === undefined ? name : existing;
    }

    snapSpeed(value) {
        if (!Number.isFinite(value)) return NaN;
        const clamped = Math.min(Math.max(value, MIN_SPEED), MAX_SPEED);
        const snapped = Math.round(clamped / SPEED_STEP) * SPEED_STEP;
        return Number(snapped.toFixed(2));
    }
}

// Initialize popup when DOM is ready
console.log('YouTube Go Brrr popup: Setting up DOMContentLoaded listener');
document.addEventListener('DOMContentLoaded', () => {
    console.log('YouTube Go Brrr popup: DOMContentLoaded fired, creating PopupManager');
    new PopupManager();
});
