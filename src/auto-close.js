/**
 * Close the tab when a video finishes.
 *
 * Listening for 'ended' on the first <video> is not enough on YouTube:
 * - SponsorBlock skips a segment that runs to the end of the video (an outro,
 *   or end cards) by pausing, seeking to the very end and calling play().
 *   YouTube's player never fires 'ended' after that seek: it shows its
 *   ended-mode for a moment, then starts the video again from 0.
 * - YouTube is a single-page app and plays ads in the same player, so the
 *   <video> on screen changes and an ad finishing looks like a video ending.
 *
 * The rule: once the content (not an ad) of a watch page has been seen
 * playing before its end, the tab closes when playback reaches the last
 * END_TOLERANCE seconds, however it got there: played to the end, skipped
 * there by SponsorBlock, or dragged there by hand. It waits END_SETTLE_DELAY
 * first, and stays open if by then the video changed, an ad is showing, a
 * playlist has a next video or an autoplay countdown is running (with
 * autoplay on it watches for the countdown for up to AUTOPLAY_COUNTDOWN_WAIT). Shorts and
 * live streams never close. The background worker closes the tab, and never
 * the last (or a pinned) tab in a window.
 */

class EndOfVideoCloser {
    constructor() {
        // { videoId, duration } of content seen playing before its end
        this.armed = null;
        this.pendingTimer = null;

        for (const type of new Set(['playing', ...END_EVENTS])) {
            document.addEventListener(type, (e) => this.onMediaEvent(e), true);
        }
    }

    isContextValid() {
        try {
            return !!(chrome.runtime && chrome.runtime.id);
        } catch (e) {
            return false;
        }
    }

    // Only the page's current copy acts: one left behind by an older injection
    // of this script would otherwise ask to close the tab a second time
    isLiveCopy() {
        return this.isContextValid() && window.__youtubeGoBrrrCloser === this;
    }

    getVideoId() {
        if (window.location.pathname !== '/watch') return null;
        const match = window.location.href.match(PATTERNS.VIDEO_ID);
        return match ? match[1] : null;
    }

    player() {
        return document.querySelector(SELECTORS.PLAYER);
    }

    isAdShowing() {
        const player = this.player();
        return !!(player && player.matches(SELECTORS.PLAYER_AD));
    }

    isLive(video) {
        const player = this.player();
        return (
            !Number.isFinite(video.duration) || !!(player && player.matches(SELECTORS.PLAYER_LIVE))
        );
    }

    // Only the watch page's own player: not hover previews, Shorts or embeds
    isMainVideo(video) {
        const player = this.player();
        return !!(player && player.contains(video) && this.getVideoId());
    }

    onMediaEvent(event) {
        const video = event.target;
        if (!(video instanceof HTMLMediaElement)) return;
        if (!this.isLiveCopy() || !this.isMainVideo(video)) return;
        if (this.isAdShowing() || this.isLive(video) || !(video.duration > 0)) return;

        const videoId = this.getVideoId();
        const atEnd = video.currentTime >= video.duration - END_TOLERANCE;

        if (!atEnd) {
            // Content playing before its end: from now on, reaching the end counts
            if (!video.paused && (event.type === 'playing' || event.type === 'timeupdate')) {
                this.armed = { videoId, duration: video.duration };
            }
            return;
        }

        const armed = this.armed;
        if (!armed || armed.videoId !== videoId) return;
        if (Math.abs(armed.duration - video.duration) > DURATION_MATCH_TOLERANCE) return;

        // Once per play-through: watching it again re-arms it
        this.armed = null;
        this.scheduleClose(videoId);
    }

    scheduleClose(videoId) {
        if (this.pendingTimer) return;
        this.pendingTimer = setTimeout(() => {
            this.pendingTimer = null;
            this.closeIfFinished(videoId);
        }, END_SETTLE_DELAY);
    }

    async closeIfFinished(videoId) {
        if (!this.isLiveCopy()) return;
        if (this.stillHere(videoId) && this.isAutoplayOn()) {
            // YouTube shows its "Up next" countdown about half a second after
            // the end: give it time to appear before deciding nothing is next
            const deadline = Date.now() + AUTOPLAY_COUNTDOWN_WAIT;
            while (Date.now() < deadline && this.stillHere(videoId) && !this.willPlayNext()) {
                await new Promise((r) => setTimeout(r, AUTOPLAY_POLL_INTERVAL));
            }
        }
        if (!this.stillHere(videoId) || this.isAdShowing() || this.willPlayNext()) return;
        const settings = await new Promise((resolve) => readSettings(resolve));
        if (!settings[STORAGE_KEYS.CLOSE_TAB_ON_END] || !this.stillHere(videoId)) return;
        try {
            chrome.runtime.sendMessage({ action: MESSAGE_ACTIONS.CLOSE_TAB });
        } catch (e) {
            // Extension reloaded: nothing to do
        }
    }

    // Same copy of the script, same video: not navigated away (or autoplayed)
    stillHere(videoId) {
        return this.isLiveCopy() && this.getVideoId() === videoId;
    }

    isAutoplayOn() {
        const toggle = document.querySelector(SELECTORS.AUTONAV_TOGGLE);
        return !!(toggle && toggle.getAttribute('aria-checked') === 'true');
    }

    /**
     * Whether YouTube is about to play something else in this tab.
     */
    willPlayNext() {
        if (new URLSearchParams(window.location.search).has('list')) {
            const panel = document.querySelector(SELECTORS.PLAYLIST_PANEL);
            const items = panel ? [...panel.querySelectorAll(SELECTORS.PLAYLIST_ITEM)] : [];
            const current = items.findIndex((item) => item.hasAttribute('selected'));
            // Can't tell where we are in the playlist: leave the tab alone
            if (current === -1) return true;
            if (current < items.length - 1) return true;
        }
        // An end screen hidden by another extension (YouTube Customizer)
        // counts as no countdown
        return this.isAutoplayOn() && isShown(document.querySelector(SELECTORS.AUTONAV_COUNTDOWN));
    }
}

function isShown(element) {
    for (let el = element; el && el !== document.documentElement; el = el.parentElement) {
        if (el.hidden || window.getComputedStyle(el).display === 'none') return false;
    }
    return !!element;
}

// Only one live copy per page, as with the speed controller
if (!window.__youtubeGoBrrrCloser || !window.__youtubeGoBrrrCloser.isContextValid()) {
    window.__youtubeGoBrrrCloser = new EndOfVideoCloser();
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = EndOfVideoCloser;
}
