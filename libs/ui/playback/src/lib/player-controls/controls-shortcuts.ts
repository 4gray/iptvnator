import {
    FILL_WINDOW_REQUEST_EVENT,
    SEEK_REQUEST_EVENT,
    type SeekRequestEvent,
} from '@iptvnator/shared/interfaces';
import {
    PLAYER_SUSPENDED_ATTRIBUTE,
    watchPlayerSuspension,
} from './controls-suspension';

export interface ControlsShortcutHandlers {
    isAvailable: () => boolean;
    /**
     * The player's host element, used to opt out of global shortcuts while
     * an ancestor is `inert` (e.g. behind the workspace's phone context
     * drawer) or marked `data-player-shortcuts-suspended` (a host surface
     * that owns the keyboard itself, such as the programme guide with the
     * player docked): both strip the player of keyboard ownership, but
     * document-level keydown listeners still fire, so shortcuts must check
     * it themselves.
     */
    hostElement?: () => HTMLElement | null;
    canTogglePaused: () => boolean;
    canSeek: () => boolean;
    canAdjustVolume: () => boolean;
    canToggleFullscreen: () => boolean;
    /**
     * Escape, before any other check. Return true when it closed something
     * (a popover, the Up next card) so the key goes no further.
     */
    onEscape: () => boolean | void;
    captureInlineEscape?: boolean;
    togglePaused: () => void;
    toggleFullscreen: () => void;
    seekBy: (deltaSeconds: number) => void;
    adjustVolume: (delta: number) => void;
    toggleMute: () => void;
    /**
     * The "Skip intro" offer, when the controls mount one. `S` activates it
     * (skips, or undoes the last skip) and Escape dismisses it once
     * `onEscape` had nothing to close. Both report false when there was
     * nothing to do, so the key stays free.
     */
    skipOffer?: () => ControlsSkipOffer | undefined;
    /**
     * Page Up / Page Down: the previous or next scene. False when the file
     * has none, so the key keeps scrolling the page.
     */
    stepScene?: (direction: 1 | -1) => boolean;
    /**
     * `T` fills the app window with the player; Escape leaves it once nothing
     * else had to close. Both report false when there was nothing to do.
     */
    fillWindow?: ControlsFillWindowAction;
}

interface ControlsFillWindowAction {
    active(): boolean;
    toggle(): boolean;
    exit(): boolean;
}

interface ControlsSkipOffer {
    activate(): boolean;
    dismiss(): boolean;
}

export const PLAYER_SHORTCUTS_SUSPENDED_SELECTOR = `[inert], [${PLAYER_SUSPENDED_ATTRIBUTE}]`;

const INTERACTIVE_SELECTOR = [
    'a[href]',
    'button',
    'input',
    'select',
    'summary',
    'textarea',
    '[contenteditable]:not([contenteditable="false"])',
    '[role="button"]',
    '[role="checkbox"]',
    '[role="combobox"]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[role="link"]',
    '[role="listbox"]',
    '[role^="menuitem"]',
    '[role="option"]',
    '[role="radio"]',
    '[role="slider"]',
    '[role="switch"]',
    '[role="textbox"]',
].join(',');

const SEEK_KEY_SECONDS: Readonly<Record<string, number>> = {
    ArrowLeft: -5,
    ArrowRight: 5,
};
const SCENE_KEY_DIRECTION: Readonly<Record<string, 1 | -1 | undefined>> = {
    PageUp: -1,
    PageDown: 1,
};
const VOLUME_KEY_STEP: Readonly<Record<string, number>> = {
    ArrowUp: 0.05,
    ArrowDown: -0.05,
};

export function targetsInteractivePlayerControl(event: KeyboardEvent): boolean {
    const path =
        typeof event.composedPath === 'function' ? event.composedPath() : [];
    const nodes = path.length > 0 ? path : [event.target];
    return nodes.some((node) => {
        const element = node as HTMLElement | null;
        if (!element || typeof element.tagName !== 'string') {
            return false;
        }
        if (
            typeof element.matches === 'function' &&
            element.matches(INTERACTIVE_SELECTOR)
        ) {
            return true;
        }
        return element.isContentEditable === true;
    });
}

export class ControlsShortcuts {
    private static readonly instances = new Set<ControlsShortcuts>();
    private static active: ControlsShortcuts | null = null;

    private handlers: ControlsShortcutHandlers | null = null;
    private stopSuspensionWatch: (() => void) | null = null;
    private readonly listener = (event: KeyboardEvent) => this.handle(event);
    private readonly seekListener = (event: Event) =>
        this.handleSeekRequest(event as SeekRequestEvent);
    private readonly fillWindowListener = () => {
        if (this.takesRequests()) this.handlers?.fillWindow?.toggle();
    };

    // The inline detail shell sees a bubbling Escape before document listeners,
    // and so does a tooltip, which would keep the player filling the window.
    private readonly inlineEscapeListener = (event: KeyboardEvent) => {
        if (
            event.key !== 'Escape' ||
            event.defaultPrevented ||
            event.repeat ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            document.fullscreenElement ||
            !this.handlers?.captureInlineEscape
        )
            return;
        const host = this.handlers.hostElement?.();
        if (
            !host ||
            !this.takesEscapeFirst(host) ||
            ControlsShortcuts.resolvePlaybackOwner() !== this
        )
            return;
        const target = event.target;
        if (
            target instanceof HTMLElement &&
            (target.isContentEditable ||
                target.closest('input, textarea, select'))
        )
            return;

        const overlays = document.querySelectorAll<HTMLElement>(
            '.cdk-overlay-backdrop, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
        );
        if (
            Array.from(overlays).some(
                (overlay) =>
                    !host.contains(overlay) &&
                    !overlay.closest(
                        '[hidden], [inert], [aria-hidden="true"]'
                    ) &&
                    overlay.checkVisibility?.({ checkVisibilityCSS: true }) !==
                        false
            )
        )
            return;
        this.handle(event);
    };

    private takesEscapeFirst(host: HTMLElement): boolean {
        return (
            host.closest('app-portal-detail-shell') !== null ||
            this.handlers?.fillWindow?.active() === true
        );
    }

    attach(handlers: ControlsShortcutHandlers): void {
        this.handlers = handlers;
        // Being suspended acts like Escape for the popovers: the surface
        // that takes over (the docked guide) owns the chrome, and a settings
        // sheet left open would keep the bar inert under hidden controls.
        this.stopSuspensionWatch?.();
        const host = handlers.hostElement?.();
        this.stopSuspensionWatch = host
            ? watchPlayerSuspension(host, () => handlers.onEscape())
            : null;
        ControlsShortcuts.instances.add(this);
        ControlsShortcuts.active ??= this;
        if (typeof document !== 'undefined') {
            document.addEventListener(
                'keydown',
                this.inlineEscapeListener,
                true
            );
            document.addEventListener('keydown', this.listener);
            document.addEventListener(SEEK_REQUEST_EVENT, this.seekListener);
            document.addEventListener(
                FILL_WINDOW_REQUEST_EVENT,
                this.fillWindowListener
            );
        }
    }

    activate(): void {
        if (this.handlers) {
            ControlsShortcuts.active = this;
        }
    }

    detach(): void {
        this.stopSuspensionWatch?.();
        this.stopSuspensionWatch = null;
        if (typeof document !== 'undefined') {
            document.removeEventListener(
                'keydown',
                this.inlineEscapeListener,
                true
            );
            document.removeEventListener('keydown', this.listener);
            document.removeEventListener(SEEK_REQUEST_EVENT, this.seekListener);
            document.removeEventListener(
                FILL_WINDOW_REQUEST_EVENT,
                this.fillWindowListener
            );
        }
        this.handlers = null;
        ControlsShortcuts.instances.delete(this);
        if (ControlsShortcuts.active === this) {
            ControlsShortcuts.active = ControlsShortcuts.lastAttachedInstance();
        }
    }

    private handle(event: KeyboardEvent): void {
        const handlers = this.handlers;
        if (!handlers) {
            return;
        }

        // If another mounted controls instance already handled this keypress
        // (it calls preventDefault below), don't double-execute it here.
        if (event.defaultPrevented) {
            return;
        }

        // A player inside an inert region is outside the interaction model
        // entirely — a modal surface above it owns the keyboard. The same
        // applies to a host surface that marks its player container
        // `data-player-shortcuts-suspended` (the programme guide docks the
        // player but keeps the arrows, Space and F for itself). This also
        // covers Escape: the surface above decides what Escape means, not
        // the player it obscures or demotes.
        if (
            handlers
                .hostElement?.()
                ?.closest(PLAYER_SHORTCUTS_SUSPENDED_SELECTOR)
        ) {
            return;
        }

        if (event.key === 'Escape') {
            if (this.handleEscape(handlers)) {
                event.preventDefault();
            }
            return;
        }

        if (
            this.shouldIgnore(event) ||
            ControlsShortcuts.resolvePlaybackOwner() !== this
        ) {
            return;
        }

        switch (event.key) {
            case ' ':
            case 'k':
            case 'K':
                if (!handlers.canTogglePaused()) {
                    return;
                }
                event.preventDefault();
                handlers.togglePaused();
                return;
            case 'f':
            case 'F':
                if (!handlers.canToggleFullscreen()) {
                    return;
                }
                event.preventDefault();
                handlers.toggleFullscreen();
                return;
            case 'ArrowLeft':
            case 'ArrowRight':
                if (!handlers.canSeek()) {
                    return;
                }
                event.preventDefault();
                handlers.seekBy(SEEK_KEY_SECONDS[event.key]);
                return;
            case 'ArrowUp':
            case 'ArrowDown':
                if (!handlers.canAdjustVolume()) {
                    return;
                }
                event.preventDefault();
                handlers.adjustVolume(VOLUME_KEY_STEP[event.key]);
                return;
            case 's':
            case 'S':
                this.handleSkipKey(event, handlers);
                return;
            case 'm':
            case 'M':
                if (!handlers.canAdjustVolume()) {
                    return;
                }
                event.preventDefault();
                handlers.toggleMute();
                return;
            default:
                this.handleSceneKey(event, handlers);
                this.handleFillWindowKey(event, handlers);
        }
    }

    /** Requests without a key go to the player that would get the key. */
    private takesRequests(): boolean {
        return (
            !this.handlers
                ?.hostElement?.()
                ?.closest(PLAYER_SHORTCUTS_SUSPENDED_SELECTOR) &&
            ControlsShortcuts.resolvePlaybackOwner() === this
        );
    }

    /** A jump asked for without a key goes to whoever owns the arrows. */
    private handleSeekRequest(event: SeekRequestEvent): void {
        const handlers = this.handlers;
        if (
            !handlers ||
            event.defaultPrevented ||
            !this.takesRequests() ||
            !handlers.canSeek()
        ) {
            return;
        }
        event.preventDefault();
        handlers.seekBy(event.detail.seconds);
    }

    /** `S` is claimed only when a segment was skipped or a skip undone. */
    private handleSkipKey(
        event: KeyboardEvent,
        handlers: ControlsShortcutHandlers
    ): void {
        if (!event.shiftKey && handlers.skipOffer?.()?.activate()) {
            event.preventDefault();
        }
    }

    /** Page Up / Page Down, claimed only when the file has scenes. */
    private handleSceneKey(
        event: KeyboardEvent,
        handlers: ControlsShortcutHandlers
    ): void {
        const direction = SCENE_KEY_DIRECTION[event.key];
        if (direction && !event.shiftKey && handlers.stepScene?.(direction)) {
            event.preventDefault();
        }
    }

    private handleFillWindowKey(
        event: KeyboardEvent,
        handlers: ControlsShortcutHandlers
    ): void {
        if (
            event.key.toLowerCase() === 't' &&
            !event.repeat &&
            handlers.fillWindow?.toggle()
        ) {
            event.preventDefault();
        }
    }

    /** Popovers and the Up next card, the skip offer, then fill window. */
    private handleEscape(handlers: ControlsShortcutHandlers): boolean {
        return (
            handlers.onEscape() === true ||
            handlers.skipOffer?.()?.dismiss() === true ||
            handlers.fillWindow?.exit() === true
        );
    }

    /**
     * Ignore modified playback keys so app/native shortcuts retain ownership,
     * and ignore events originating from a dialog or interactive control
     * anywhere in the composed path. Escape is handled before this check so
     * it can still close controls popovers while a modifier key is held.
     */
    private shouldIgnore(event: KeyboardEvent): boolean {
        if (event.metaKey || event.ctrlKey || event.altKey) {
            return true;
        }

        return targetsInteractivePlayerControl(event);
    }

    private static resolvePlaybackOwner(): ControlsShortcuts | null {
        if (this.active?.handlers?.isAvailable()) {
            return this.active;
        }

        let fallback: ControlsShortcuts | null = null;
        for (const instance of this.instances) {
            if (instance.handlers?.isAvailable()) {
                fallback = instance;
            }
        }
        this.active = fallback;
        return fallback;
    }

    private static lastAttachedInstance(): ControlsShortcuts | null {
        let last: ControlsShortcuts | null = null;
        for (const instance of this.instances) {
            last = instance;
        }
        return last;
    }
}
