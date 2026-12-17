import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { smoothScrollBehavior } from '@iptvnator/ui/motion';

export function scrollChannelViewportToIndex(
    viewport: CdkVirtualScrollViewport,
    index: number,
    itemSize: number
): void {
    viewport.checkViewportSize();
    const viewportSize = viewport.getViewportSize();
    if (viewportSize > 0 && itemSize > 0) {
        const centeredOffset = Math.max(
            0,
            index * itemSize - Math.max(0, (viewportSize - itemSize) / 2)
        );
        viewport.scrollToOffset(centeredOffset, smoothScrollBehavior());
    } else {
        viewport.scrollToIndex(index, smoothScrollBehavior());
    }
    viewport.elementRef.nativeElement.focus({ preventScroll: true });
}
