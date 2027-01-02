import {
    DestroyRef,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import type { AndroidPlaybackWindow } from './android-native-playback-request';

export type AndroidInlineMode = 'over' | 'under';

/** [x, y, width, height, viewportWidth, pageColor] in CSS pixels. */
export type AndroidInlineRect = [
    number,
    number,
    number,
    number,
    number,
    string,
];

const ACTIONS = '.web-player-android-actions';
/** Tooltips follow every focus move on a TV and must not hide the video. */
const OVERLAY = '.cdk-overlay-pane:not(.mat-mdc-tooltip-panel)';

export function androidInlineMode(
    window: AndroidPlaybackWindow | null
): AndroidInlineMode | null {
    const mode = window?.iptvnatorAndroidInlinePlayback;
    return mode === 'over' || mode === 'under' ? mode : null;
}

function opaque(color: string): boolean {
    return (
        color !== 'transparent' &&
        !/^rgba\((\s*[\d.]+\s*,){3}\s*0\s*\)$/.test(color)
    );
}

function hex(color: string): string {
    const parts = /(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(color);
    if (!parts) return '#000000';
    return (
        '#' +
        parts
            .slice(1, 4)
            .map((part) => Number(part).toString(16).padStart(2, '0'))
            .join('')
    );
}

/**
 * Experimental stand. While the Android shell plays Media3 inside the main
 * window, this reports where the player is on the page. In `under` mode the
 * video sits below the WebView, so the page stops painting in that rectangle.
 */
export class AndroidInlineSurface {
    private readonly id = signal<string | null>(null);
    private mode: AndroidInlineMode = 'over';
    private surface: HTMLElement | null = null;
    private frame = 0;
    private last = '';
    private pageColor = '#000000';
    private cleared: {
        element: HTMLElement;
        name: string;
        value: string;
        priority: string;
    }[] = [];

    /** Media3 is playing inside the page rectangle. */
    readonly active = computed(() => this.id() !== null && this.pending());

    /** `pending` says the shell is still playing the launch this player made. */
    constructor(
        private readonly window: AndroidPlaybackWindow | null,
        private readonly pending: () => boolean
    ) {
        effect(() => {
            if (!this.active()) untracked(() => this.stop());
        });
        inject(DestroyRef).onDestroy(() => this.stop());
    }

    /** The rectangle for the launch message, or null when the shell plays in its own screen. */
    open(
        id: string,
        surface: HTMLElement,
        allowed: boolean
    ): AndroidInlineRect | null {
        const mode = androidInlineMode(this.window);
        this.stop();
        if (!mode || !this.window || !allowed) return null;
        this.id.set(id);
        this.mode = mode;
        this.surface = surface;
        if (mode === 'under') this.punchHole(surface);
        const rect = this.measure();
        this.last = JSON.stringify(rect);
        const tick = () => {
            if (!this.id()) return;
            this.report();
            this.frame = this.window?.requestAnimationFrame(tick) ?? 0;
        };
        this.frame = this.window.requestAnimationFrame(tick);
        return rect;
    }

    /** The shell leaves fullscreen by itself on Back. */
    enterFullscreen(): void {
        if (this.active()) this.post(['nativeFullscreen', this.id(), true]);
    }

    /** End the layer and run `done` once its result has settled the position. */
    finish(done: () => void): boolean {
        const id = this.id();
        if (!this.active() || !this.window) return false;
        this.window.addEventListener(
            'iptvnator:android-playback-result',
            // Another stream chosen meanwhile has already stopped this surface.
            () => this.id() === id && done(),
            { once: true }
        );
        this.post(['finishNative', id]);
        return true;
    }

    stop(): void {
        if (!this.id()) return;
        this.id.set(null);
        this.surface = null;
        this.window?.cancelAnimationFrame(this.frame);
        for (const { element, name, value, priority } of this.cleared) {
            element.style.setProperty(name, value, priority);
        }
        this.cleared = [];
    }

    private report(): void {
        const rect = this.measure();
        const next = JSON.stringify(rect);
        if (next === this.last) return;
        this.last = next;
        this.post(['nativeBounds', this.id(), rect]);
    }

    private measure(): AndroidInlineRect {
        const window = this.window;
        const surface = this.surface;
        if (!window || !surface) return [0, 0, 0, 0, 1, this.pageColor];
        const box = surface.getBoundingClientRect();
        let top = box.top;
        let width = box.width;
        if (this.mode === 'over') {
            // The video covers the page, so its buttons need a strip of their own
            // and an open menu or dialog needs the whole rectangle.
            const actions = surface.querySelector(ACTIONS);
            if (actions) {
                top = Math.max(top, actions.getBoundingClientRect().bottom + 8);
            }
            if (window.document.querySelector(OVERLAY)) width = 0;
        }
        const round = (value: number) => Math.round(value * 100) / 100;
        return [
            round(box.left),
            round(top),
            round(width),
            round(Math.max(0, box.bottom - top)),
            window.innerWidth,
            this.pageColor,
        ];
    }

    /** Clear every background between the page root and the player. */
    private punchHole(surface: HTMLElement): void {
        const document = surface.ownerDocument;
        const view = document.defaultView;
        if (!view) return;
        let color: string | null = null;
        for (
            let element: HTMLElement | null = surface;
            element;
            element = element.parentElement
        ) {
            const style = view.getComputedStyle(element);
            if (
                opaque(style.backgroundColor) ||
                style.backgroundImage !== 'none'
            ) {
                if (opaque(style.backgroundColor)) {
                    color = style.backgroundColor;
                }
                for (const [name, value] of [
                    ['background-color', 'transparent'],
                    ['background-image', 'none'],
                ]) {
                    this.cleared.push({
                        element,
                        name,
                        value: element.style.getPropertyValue(name),
                        priority: element.style.getPropertyPriority(name),
                    });
                    element.style.setProperty(name, value, 'important');
                }
            }
        }
        // The shell paints this color behind the now transparent page.
        if (color) this.pageColor = hex(color);
    }

    private post(message: unknown[]): void {
        try {
            this.window?.TvShell?.postMessage(JSON.stringify(message));
        } catch {
            // A destroyed document may have already lost access to its bridge.
        }
    }
}
