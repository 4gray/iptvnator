import { BACK_REQUEST_EVENT } from '@iptvnator/shared/interfaces';
import { CouchArrowPresses } from './couch-seek';
import { CouchSelection } from './couch-selection';

export const COUCH_TIMINGS = {
    /** Jump of the remote's previous / next keys, in seconds. */
    skipSeconds: 60,
    /** Jumps of one, two and three quick presses of left or right. */
    arrowJumpSeconds: [10, 60, 600],
    arrowMultiPressMs: 400,
    homeDoublePressMs: 500,
    okDoublePressMs: 350,
    /** How long the picture stays selected while a new channel loads. */
    pictureHoldMs: 5000,
};

/** The part of `window.__tvShell` (tv.js) the couch mode uses. */
export interface CouchTvShell {
    back(): boolean;
}

const FULLSCREEN_BUTTON = '[data-player-fullscreen-toggle]';
const RETRY_BUTTON =
    'app-embedded-mpv-player .embedded-mpv-player__retry:not([disabled])';
const PLAYER = 'app-embedded-mpv-player, app-web-player-view';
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
 * Back from the picture, jumps while watching, and fullscreen.
 */
export class CouchController {
    private readonly arrows: CouchArrowPresses;
    private lastOkAt = -Infinity;
    private lastHomeAt = -Infinity;
    private homePresses = 0;
    private menuHandledAt = -Infinity;
    private pictureHold: ReturnType<typeof setInterval> | undefined;
    private detachers: (() => void)[] = [];

    constructor(
        private readonly doc: Document,
        private readonly selection: CouchSelection,
        private readonly seekBy: (seconds: number) => void,
        private readonly tvShell: () => CouchTvShell | undefined
    ) {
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
            }
        });
        this.listen(this.doc, 'fullscreenchange', () =>
            this.onFullscreenChange()
        );
        this.listen(view, 'pointerdown', () => this.releasePicture());
        this.listen(this.doc, BACK_REQUEST_EVENT, (event) =>
            this.onBack(event)
        );
    }

    detach(): void {
        this.detachers.forEach((detach) => detach());
        this.detachers = [];
        this.arrows.cancel();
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
        // The live view takes the channel keys; the player it rebuilds must
        // not lose the selection.
        if (event.key === 'PageUp' || event.key === 'PageDown') {
            if (this.isWatching(target)) this.holdPicture();
            return;
        }
        this.releasePicture();
        // Ctrl+Home is the keyboard's Home button, except in a text field.
        if (
            event.key === 'BrowserHome' ||
            (event.ctrlKey && event.key === 'Home' && !isTextField(target))
        ) {
            consume(event);
            if (!event.repeat) this.goHome();
            return;
        }
        if (event.ctrlKey) return;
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
            case 'ContextMenu':
                if (event.repeat || !this.toggleFullscreen()) return;
                consume(event);
                this.menuHandledAt = Date.now();
                return;
            case 'ArrowLeft':
            case 'ArrowRight':
                if (!this.isWatching(target)) return;
                consume(event);
                // A held key counts once.
                if (!event.repeat) {
                    this.arrows.press(event.key === 'ArrowRight' ? 1 : -1);
                }
                return;
            case 'Enter':
                if (this.isWatching(target)) this.onOk(event, target);
                return;
        }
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
        if (event.repeat) {
            consume(event);
            return;
        }
        const retry = this.doc.querySelector<HTMLButtonElement>(RETRY_BUTTON);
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

    /** False when there is no player to put in fullscreen. */
    private toggleFullscreen(): boolean {
        if (this.doc.fullscreenElement) {
            void this.doc.exitFullscreen().catch(() => undefined);
            return true;
        }
        // Pressing the player's own button works for every player.
        const button = this.doc.querySelector<HTMLButtonElement>(
            `${FULLSCREEN_BUTTON}:not([disabled])`
        );
        button?.click();
        return button !== null;
    }

    /** Once: list and picture swap. Twice quickly: the icon rail. */
    private goHome(): void {
        const now = Date.now();
        const double = now - this.lastHomeAt < COUCH_TIMINGS.homeDoublePressMs;
        this.lastHomeAt = double ? -Infinity : now;
        const press = ++this.homePresses;
        const act = (fromPicture: boolean) => {
            if (double) {
                this.selection.selectSectionIcon();
            } else if (fromPicture) {
                this.selection.returnToList();
            } else {
                this.selection.remember(this.doc.activeElement);
                if (!this.selection.selectPicture()) {
                    this.selection.selectSectionIcon();
                }
            }
        };
        if (!this.doc.fullscreenElement) {
            act(this.selection.isPicture(this.doc.activeElement));
            return;
        }
        void this.doc
            .exitFullscreen()
            .then(() => {
                if (press === this.homePresses) act(true);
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
