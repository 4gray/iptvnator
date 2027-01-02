import {
    DestroyRef,
    ElementRef,
    Injectable,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { MINI_PLAYER_HOST } from '../mini-player/mini-player-action';

const FILL_CLASS = 'web-player-view--fill-window';
/** On the root element, for chrome outside the player (the window buttons). */
const ROOT_CLASS = 'player-fills-window';
/** Height of the desktop window buttons and of the strip that drags it. */
const TITLE_BAR_HEIGHT = '32px';

/**
 * "Fill window": the player covers the app window without OS fullscreen.
 *
 * Provided by `WebPlayerViewComponent`, whose host element spans every engine
 * remount, so the mode survives episode and channel switches. The host opens
 * as a manual popover: the browser's top layer ignores the transforms,
 * clipping and stacking contexts of the page around it, and nothing is moved
 * in the DOM, so playback is not interrupted.
 */
@Injectable()
export class PlayerFillWindow {
    private readonly surface: HTMLElement =
        inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    private readonly root = this.surface.ownerDocument.documentElement;
    private readonly hasTitleBar = inject(RuntimeCapabilitiesService)
        .isElectron;
    private readonly filled = signal(false);

    readonly active = this.filled.asReadonly();
    readonly available =
        inject(MINI_PLAYER_HOST, { optional: true }) !== true &&
        typeof this.surface.showPopover === 'function';

    constructor() {
        const stopFollowing = this.exitAfterWindowFullscreen();
        inject(DestroyRef).onDestroy(() => {
            stopFollowing?.();
            this.exit();
        });
    }

    /** Leave while `condition` holds, e.g. for the playback error panel. */
    exitWhen(condition: () => boolean): void {
        effect(() => {
            if (condition()) untracked(() => this.exit());
        });
    }

    toggle(): void {
        if (!this.exit()) this.enter();
    }

    enter(): void {
        // An element in fullscreen cannot be opened as a popover.
        if (
            !this.available ||
            this.filled() ||
            this.surface.ownerDocument.fullscreenElement
        ) {
            return;
        }
        this.surface.setAttribute('popover', 'manual');
        try {
            this.surface.showPopover();
        } catch {
            this.surface.removeAttribute('popover');
            return;
        }
        this.surface.classList.add(FILL_CLASS);
        this.root.classList.add(ROOT_CLASS);
        if (this.hasTitleBar) {
            this.surface.style.setProperty(
                '--player-top-inset',
                TITLE_BAR_HEIGHT
            );
        }
        this.filled.set(true);
    }

    /** True when the player was filling the window. */
    exit(): boolean {
        if (!this.filled()) return false;
        // Removing the attribute also closes the popover, but only for an
        // element that is still in the document.
        if (this.surface.isConnected) this.surface.hidePopover();
        this.surface.removeAttribute('popover');
        this.surface.classList.remove(FILL_CLASS);
        this.surface.style.removeProperty('--player-top-inset');
        this.root.classList.remove(ROOT_CLASS);
        this.filled.set(false);
        return true;
    }

    /**
     * Fullscreen of the app window itself (F11, View menu) only makes the
     * filled window larger; leaving it brings the page back. Maximizing
     * reports through the same channel, so only that change counts.
     */
    private exitAfterWindowFullscreen(): (() => void) | undefined {
        const bridge = window.electron;
        let fullScreen: boolean | undefined;
        // The window may already be in fullscreen when the player opens.
        void bridge
            ?.getWindowState?.()
            .then((state) => (fullScreen ??= state?.isFullScreen))
            .catch(() => undefined);
        return bridge?.onWindowStateChange?.(({ isFullScreen }) => {
            if (fullScreen && !isFullScreen) this.exit();
            fullScreen = isFullScreen;
        });
    }
}
