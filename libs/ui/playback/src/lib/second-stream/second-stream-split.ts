import { signal } from '@angular/core';

/** Narrowest share of the stage either side-by-side tile may take, in %. */
export const MULTIVIEW_SPLIT_MIN = 30;
export const MULTIVIEW_SPLIT_MAX = 70;
const CENTER = 50;
const KEY_STEP = 2;

const clamp = (value: number) =>
    Math.round(
        Math.min(MULTIVIEW_SPLIT_MAX, Math.max(MULTIVIEW_SPLIT_MIN, value))
    );
const isRtl = (element: Element) =>
    getComputedStyle(element).direction === 'rtl';

/**
 * The side-by-side divider: the left tile's share of the stage width. Limited
 * to 30–70% so neither letterboxed picture gets too small; double-click or
 * Home puts it back in the middle. Measured from the inline start, so it
 * mirrors with the grid in right-to-left layouts.
 */
export class SecondStreamSplit {
    readonly min = MULTIVIEW_SPLIT_MIN;
    readonly max = MULTIVIEW_SPLIT_MAX;
    readonly value = signal(CENTER);
    readonly dragging = signal(false);
    private stage: HTMLElement | null = null;
    private rtl = false;
    private frame = 0;
    private pending: number | null = null;

    down(event: PointerEvent): void {
        if (event.button !== 0) return;
        const handle = event.currentTarget as HTMLElement;
        this.stage = handle.closest<HTMLElement>('[data-multiview-stage]');
        if (!this.stage) return;
        this.rtl = isRtl(this.stage);
        event.preventDefault();
        handle.setPointerCapture?.(event.pointerId);
        this.dragging.set(true);
    }

    move(event: PointerEvent): void {
        if (!this.dragging() || !this.stage) return;
        const rect = this.stage.getBoundingClientRect();
        if (rect.width <= 0) return;
        const offset = this.rtl
            ? rect.right - event.clientX
            : event.clientX - rect.left;
        this.pending = clamp((offset / rect.width) * 100);
        // One layout change per frame: every resize re-sizes both video helpers.
        this.frame ||= requestAnimationFrame(() => {
            this.frame = 0;
            if (this.pending !== null) this.value.set(this.pending);
            this.pending = null;
        });
    }

    up(): void {
        if (!this.dragging()) return;
        this.dragging.set(false);
        this.stage = null;
    }

    key(event: KeyboardEvent): void {
        const forward =
            event.target instanceof Element && isRtl(event.target)
                ? 'ArrowLeft'
                : 'ArrowRight';
        const step =
            event.key === forward
                ? KEY_STEP
                : event.key === 'ArrowLeft' || event.key === 'ArrowRight'
                  ? -KEY_STEP
                  : null;
        if (event.key === 'Home') this.reset();
        else if (event.key === 'End') this.value.set(MULTIVIEW_SPLIT_MAX);
        else if (step !== null) this.value.update((v) => clamp(v + step));
        else return;
        event.preventDefault();
        event.stopPropagation();
    }

    reset(): void {
        this.value.set(CENTER);
    }

    dispose(): void {
        if (this.frame) cancelAnimationFrame(this.frame);
        this.frame = 0;
    }
}
