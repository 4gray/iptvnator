import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import {
    afterNextRender,
    afterRenderEffect,
    DestroyRef,
    inject,
    untracked,
    type Signal,
} from '@angular/core';
import type { EditorChannel } from '../catalog/channel-editor-catalog.model';
import { EDITOR_ROW_HEIGHT } from '../row/editor-row.component';
import { ChannelEditorView } from '../state/channel-editor-view';
import { scrollToReveal } from './editor-board-window';

/**
 * Keeps the row the keyboard is on in view when it moves, and when the window
 * of rows gets shorter: the action bar opens under the row just picked.
 * `covered` is what lies over the top of the window.
 */
export function followActiveRow(
    viewport: Signal<CdkVirtualScrollViewport>,
    indexOf: (channel: EditorChannel) => number,
    covered = 0
): void {
    const active = inject(ChannelEditorView).active;
    const destroyRef = inject(DestroyRef);
    /** Null without such a row, else where to scroll or whether it is seen. */
    const locate = () => {
        const channel = active();
        const index = channel ? indexOf(channel) : -1;
        if (index < 0) return null;
        const target = scrollToReveal(
            viewport().measureScrollOffset() + covered,
            viewport().getViewportSize() - covered,
            index * EDITOR_ROW_HEIGHT,
            EDITOR_ROW_HEIGHT
        );
        return { target };
    };
    const reveal = () => {
        const target = locate()?.target ?? null;
        if (target !== null) viewport().scrollToOffset(target - covered);
    };

    afterRenderEffect(() => {
        // Only a new position scrolls: hiding a channel must not.
        active();
        untracked(reveal);
    });
    afterNextRender(() => {
        const observer = new ResizeObserver(() => {
            // Measured before the viewport learns its new size. A row that
            // was scrolled away stays away.
            const wasInView = locate()?.target === null;
            viewport().checkViewportSize();
            if (wasInView) reveal();
        });
        observer.observe(viewport().elementRef.nativeElement);
        destroyRef.onDestroy(() => observer.disconnect());
    });
}
