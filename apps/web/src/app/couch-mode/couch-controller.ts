import { BACK_REQUEST_EVENT } from '@iptvnator/shared/interfaces';
import { CouchChannels } from './couch-channels';
import { CouchOkPress } from './couch-ok-press';
import { CouchArrowPresses } from './couch-seek';
import { CouchSelection } from './couch-selection';
import { CouchZones } from './couch-zones';

export const COUCH_TIMINGS = {
    /** Jump of the remote's previous / next keys, in seconds. */
    skipSeconds: 60,
    /** Jumps of one, two and three quick presses of left or right. */
    arrowJumpSeconds: [10, 60, 600],
    arrowMultiPressMs: 400,
    okDoublePressMs: 350,
    /** OK held this long toggles fullscreen. */
    okHoldMs: 450,
    /** How soon after Left a focus reaching the rail comes from that key. */
    railEntryMs: 500,
    /** How long the picture stays selected while a new channel loads. */
    pictureHoldMs: 5000,
};

/** The part of `window.__tvShell` (tv.js) the couch mode uses. */
export interface CouchTvShell {
    back(): boolean;
}

const FULLSCREEN_BUTTON = '[data-player-fullscreen-toggle]';
const RETRY_BUTTON = '.embedded-mpv-player__retry:not([disabled])';
/** Set on a surface that owns the player's keys and chrome (the docked mini player). */
const SUSPENDED = '[data-player-shortcuts-suspended]';
const EMBEDDED_PLAYER = 'app-embedded-mpv-player';
const EPG_GUIDE = 'app-epg-guide';
const MULTIVIEW_STAGE = '[data-multiview-stage]';
const PLAYER = `${EMBEDDED_PLAYER}, app-web-player-view`;
/**
 * The views that answer a channel change: the live layouts, the M3U player and
 * the live tab of the collections (favorites, recently viewed).
 */
const LIVE_VIEW =
    'app-live-stream-layout, app-stalker-live-stream-layout, ' +
    'app-video-player, app-unified-live-tab';
export const OPEN_OVERLAY =
    '.cdk-overlay-pane [role="dialog"], .cdk-overlay-pane [role="menu"], ' +
    '.cdk-overlay-pane [role="listbox"], .cdk-overlay-pane mat-bottom-sheet-container';
/** The `contextmenu` event a Menu key press still raises after its keydown. */
const MENU_ECHO_MS = 1000;

function isTextField(element: Element): boolean {
    return (
        element.closest('input, textarea, [contenteditable="true"]') !== null
    );
}

function consume(event: Event): void {
    event.preventDefault();
    event.stopImmediatePropagation();
}

/**
 * What a TV remote needs on top of the spatial navigation of `tv.js`: Home,
 * Back from the picture, channel keys and numbers, jumps while watching, and
 * fullscreen.
 */
export class CouchController {
    private readonly arrows: CouchArrowPresses;
    private lastOkAt = -Infinity;
    private readonly zones: CouchZones;
    private homePresses = 0;
    private menuHandledAt = -Infinity;
    private leftAt = -Infinity;
    private readonly okPress = new CouchOkPress(COUCH_TIMINGS.okHoldMs, () => {
        this.lastOkAt = -Infinity;
        this.toggleFullscreen();
    });
    private pictureHold: ReturnType<typeof setInterval> | undefined;
    private detachers: (() => void)[] = [];

    constructor(
        private readonly doc: Document,
        private readonly selection: CouchSelection,
        private readonly seekBy: (seconds: number) => void,
        private readonly tvShell: () => CouchTvShell | undefined,
        private readonly channels: CouchChannels
    ) {
        this.zones = new CouchZones(doc, selection);
        this.arrows = new CouchArrowPresses(
            COUCH_TIMINGS.arrowJumpSeconds,
            COUCH_TIMINGS.arrowMultiPressMs,
            (seconds) => this.seekBy(seconds)
        );
    }

    attach(): void {
        const view = this.doc.defaultView ?? window;
        // Window capture runs before tv.js and the application.
        this.listen(view, 'keydown', (event) =>
            this.onKeyDown(event as KeyboardEvent)
        );
        this.listen(view, 'contextmenu', (event) => {
            if (Date.now() - this.menuHandledAt < MENU_ECHO_MS) consume(event);
        });
        this.listen(this.doc, 'focusin', (event) => {
            if (!this.doc.fullscreenElement) {
                this.selection.remember(event.target as Element);
                this.zones.remember(event.target as Element);
            }
            this.onRailEntry(event as FocusEvent);
        });
        this.listen(view, 'keyup', (event) => {
            if ((event as KeyboardEvent).key === 'Enter') {
                this.okPress.release();
            }
        });
        this.listen(view, 'blur', (event) => {
            if (event.target === view) this.okPress.cancel();
        });
        this.listen(this.doc, 'fullscreenchange', () =>
            this.onFullscreenChange()
        );
        this.listen(view, 'pointerdown', () => this.releasePicture());
        this.listen(this.doc, BACK_REQUEST_EVENT, (event) =>
            this.onBack(event)
        );
    }

    /** The Home key, when the application receives it instead of the page. */
    pressHome(): void {
        // An open dialog keeps the remote's keys, as for the page's own Home.
        if (this.doc.querySelector(OPEN_OVERLAY)) return;
        this.releasePicture();
        this.goHome();
    }

    detach(): void {
        this.detachers.forEach((detach) => detach());
        this.detachers = [];
        this.arrows.cancel();
        this.channels.cancel();
        this.okPress.cancel();
        this.releasePicture();
    }

    private listen(
        target: EventTarget,
        type: string,
        listener: (event: Event) => void
    ): void {
        target.addEventListener(type, listener, true);
        this.detachers.push(() =>
            target.removeEventListener(type, listener, true)
        );
    }

    private onKeyDown(event: KeyboardEvent): void {
        const target = event.target;
        if (
            event.defaultPrevented ||
            event.altKey ||
            event.shiftKey ||
            event.metaKey ||
            !(target instanceof Element)
        ) {
            return;
        }
        if (event.key === 'PageUp' || event.key === 'PageDown') {
            if (!event.ctrlKey) this.onChannelKey(event, target);
            return;
        }
        this.releasePicture();
        if (this.onHomeKey(event, target)) return;
        if (event.ctrlKey) return;
        if (this.onDigitKey(event, target)) return;
        this.onRemoteKey(event, target);
    }

    /** Ctrl+Home is the keyboard's Home button, except in a text field. */
    private onHomeKey(event: KeyboardEvent, target: Element): boolean {
        if (
            event.key !== 'BrowserHome' &&
            !(event.ctrlKey && event.key === 'Home' && !isTextField(target))
        ) {
            return false;
        }
        // An open dialog keeps the remote's keys.
        if (this.doc.querySelector(OPEN_OVERLAY)) return false;
        consume(event);
        if (!event.repeat) this.goHome();
        return true;
    }

    /**
     * A digit of a channel number, by physical key: unshifted digits are
     * symbols on some layouts. Inside the multiview stage they select a window.
     */
    private onDigitKey(event: KeyboardEvent, target: Element): boolean {
        const digit = /^(?:Digit|Numpad)([0-9])$/.exec(event.code)?.[1];
        if (
            digit === undefined ||
            !this.doc.querySelector(LIVE_VIEW) ||
            !this.takesChannelInput(target) ||
            target.closest(MULTIVIEW_STAGE)
        ) {
            return false;
        }
        consume(event);
        if (!event.repeat) this.channels.addDigit(digit);
        return true;
    }

    /** The media keys, the menu key, the horizontal arrows and OK. */
    private onRemoteKey(event: KeyboardEvent, target: Element): void {
        switch (event.key) {
            case 'MediaTrackNext':
            case 'MediaTrackPrevious':
                if (!this.doc.querySelector(PLAYER)) return;
                consume(event);
                if (!event.repeat) {
                    this.seekBy(
                        event.key === 'MediaTrackNext'
                            ? COUCH_TIMINGS.skipSeconds
                            : -COUCH_TIMINGS.skipSeconds
                    );
                }
                return;
            case 'MediaPlayPause':
                // Web players follow the media key by themselves; the embedded
                // one does not, so it gets its own shortcut, which unlike
                // Space never presses the focused button.
                if (!this.doc.querySelector(EMBEDDED_PLAYER)) return;
                consume(event);
                if (!event.repeat) this.pressShortcut('k');
                return;
            case 'ContextMenu':
                if (
                    event.repeat ||
                    this.doc.querySelector(OPEN_OVERLAY) ||
                    !this.toggleFullscreen()
                ) {
                    return;
                }
                consume(event);
                this.menuHandledAt = Date.now();
                return;
            case 'ArrowLeft':
            case 'ArrowRight':
                if (!this.isWatching(target)) {
                    if (event.key === 'ArrowLeft') this.leftAt = Date.now();
                    return;
                }
                consume(event);
                // A held key counts once.
                if (!event.repeat) {
                    this.arrows.press(event.key === 'ArrowRight' ? 1 : -1);
                }
                return;
            case 'Enter':
                this.onEnter(event, target);
                return;
        }
    }

    /**
     * While something plays, a held OK toggles fullscreen and nothing else, so
     * a press only acts once released early.
     */
    private onEnter(event: KeyboardEvent, target: Element): void {
        if (this.okPress.isReplay(event)) {
            if (this.isWatching(target)) this.onOk(event, target);
            return;
        }
        const holdable =
            this.takesChannelInput(target) &&
            (!!this.doc.fullscreenElement || !!this.doc.querySelector(PLAYER));
        // A held OK acts once: its repeats must not start the channel again.
        if (event.repeat) {
            if (holdable || this.okPress.pending || this.isWatching(target)) {
                consume(event);
            }
            return;
        }
        // OK confirms a channel number being typed.
        if (this.channels.typing) {
            consume(event);
            this.channels.submit();
            return;
        }
        if (holdable) {
            consume(event);
            this.okPress.start(target);
            return;
        }
        if (this.isWatching(target)) this.onOk(event, target);
    }

    /** Left into the rail lands on the section on screen, not the nearest icon. */
    private onRailEntry(event: FocusEvent): void {
        const from = event.relatedTarget as Element | null;
        if (
            Date.now() - this.leftAt > COUCH_TIMINGS.railEntryMs ||
            !(event.target as Element).closest('.app-rail') ||
            from?.closest('.app-rail')
        ) {
            return;
        }
        this.leftAt = -Infinity;
        // After the layer that is moving the focus has finished.
        setTimeout(() => this.selection.selectSectionIcon());
    }

    /** True when a player took the shortcut. */
    private pressShortcut(key: string): boolean {
        return !this.doc.body.dispatchEvent(
            new KeyboardEvent('keydown', {
                key,
                bubbles: true,
                cancelable: true,
            })
        );
    }

    /** Text fields and open dialogs keep their keys. */
    private takesChannelInput(target: Element): boolean {
        return !isTextField(target) && !this.doc.querySelector(OPEN_OVERLAY);
    }

    /**
     * An open programme guide steps days with Page Up/Down. It takes the keys
     * aimed at itself, and at the page when nothing has the focus.
     */
    private guideOwnsKeys(target: Element): boolean {
        const guide = this.doc.querySelector(EPG_GUIDE);
        return (
            !!guide &&
            (guide.contains(target) ||
                target === this.doc.body ||
                target === this.doc.documentElement)
        );
    }

    /** The remote's CH+ (`PageUp`) is the next channel, CH- the previous one. */
    private onChannelKey(event: KeyboardEvent, target: Element): void {
        // Without a player on a live view, the keys keep paging through the
        // lists: a film or a series has no channel to change.
        if (
            !this.doc.querySelector(PLAYER) ||
            !this.doc.querySelector(LIVE_VIEW) ||
            !this.takesChannelInput(target) ||
            this.guideOwnsKeys(target)
        ) {
            return;
        }
        // The player rebuilt for the new channel must not lose the selection.
        if (this.isWatching(target)) this.holdPicture();
        else this.releasePicture();
        consume(event);
        this.channels.zap(event.key === 'PageUp' ? 1 : -1);
    }

    /**
     * The picture is selected, or nothing else is in fullscreen. A focused
     * control there (a settings panel, a channel list) keeps its arrows and OK;
     * the fullscreen button does not, so that one OK never presses it.
     */
    private isWatching(target: Element): boolean {
        if (this.selection.isPicture(target)) return true;
        const screen = this.doc.fullscreenElement;
        return (
            !!screen &&
            (target === screen ||
                target === this.doc.body ||
                target.matches(FULLSCREEN_BUTTON))
        );
    }

    /**
     * Twice toggles fullscreen. Once stays what the application does, except
     * that it must not press the fullscreen button.
     */
    private onOk(event: KeyboardEvent, target: Element): void {
        const retry = this.retryButton(target);
        if (retry) {
            consume(event);
            retry.click();
            return;
        }
        const now = Date.now();
        const double = now - this.lastOkAt < COUCH_TIMINGS.okDoublePressMs;
        this.lastOkAt = double ? -Infinity : now;
        const button = target.closest('button');
        if (double || !button || button.matches(FULLSCREEN_BUTTON)) {
            consume(event);
        }
        if (double) this.toggleFullscreen();
    }

    /**
     * The retry button of the player OK is aimed at: the one holding the
     * picture, or the one in fullscreen. Another player's failure is not
     * this press's business.
     */
    private retryButton(target: Element): HTMLButtonElement | null {
        const screen = this.doc.fullscreenElement;
        const player =
            target.closest(EMBEDDED_PLAYER) ??
            (screen?.matches(EMBEDDED_PLAYER)
                ? screen
                : screen?.querySelector(EMBEDDED_PLAYER));
        return player?.querySelector<HTMLButtonElement>(RETRY_BUTTON) ?? null;
    }

    /** False when there is no player to put in fullscreen. */
    private toggleFullscreen(): boolean {
        if (this.doc.fullscreenElement) {
            void this.doc.exitFullscreen().catch(() => undefined);
            return true;
        }
        // Never put the picture in fullscreen behind an open dialog.
        if (this.doc.querySelector(OPEN_OVERLAY)) return false;
        // Pressing the player's own button works for every player that has one.
        // A player whose keys a surface took over (the docked mini player) is
        // left to that surface.
        const button = Array.from(
            this.doc.querySelectorAll<HTMLButtonElement>(
                `${FULLSCREEN_BUTTON}:not([disabled])`
            )
        ).find((candidate) => !candidate.closest(SUSPENDED));
        if (button) {
            button.click();
            return true;
        }
        // With the shared controls off, web players only have their shortcut.
        const player = Array.from(this.doc.querySelectorAll(PLAYER)).find(
            (candidate) => !candidate.closest(SUSPENDED)
        );
        return !!player && this.pressShortcut('f');
    }

    /** Each press goes to the next area of the page, in a loop. */
    private goHome(): void {
        const press = ++this.homePresses;
        if (!this.doc.fullscreenElement) {
            this.zones.selectNext(this.zones.zoneOf(this.doc.activeElement));
            return;
        }
        // Fullscreen shows the picture: leave it and go to what follows.
        void this.doc
            .exitFullscreen()
            .then(() => {
                if (press === this.homePresses) {
                    this.zones.selectNext('picture');
                }
            })
            .catch(() => undefined);
    }

    private holdPicture(): void {
        this.releasePicture();
        const until = Date.now() + COUCH_TIMINGS.pictureHoldMs;
        this.pictureHold = setInterval(() => {
            if (Date.now() > until) {
                this.releasePicture();
            } else if (
                !this.selection.isPicture(this.doc.activeElement) &&
                !this.doc.querySelector(OPEN_OVERLAY)
            ) {
                this.selection.selectPicture();
            }
        }, 250);
    }

    private releasePicture(): void {
        clearInterval(this.pictureHold);
        this.pictureHold = undefined;
    }

    private onFullscreenChange(): void {
        // In fullscreen the arrows act on the picture; afterwards they must
        // move through the list again.
        setTimeout(() => {
            if (this.doc.fullscreenElement) {
                this.selection.selectPicture();
            } else if (this.selection.isLost()) {
                this.selection.returnToList();
            }
        }, 250);
    }

    private onBack(event: Event): void {
        this.releasePicture();
        if (
            this.doc.fullscreenElement ||
            this.doc.querySelector(OPEN_OVERLAY)
        ) {
            if (this.tvShell()?.back()) event.preventDefault();
            return;
        }
        if (this.selection.isPicture(this.doc.activeElement)) {
            event.preventDefault();
            this.selection.returnToList();
        }
    }
}
