import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';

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
        viewport.scrollToOffset(centeredOffset, 'smooth');
    } else {
        viewport.scrollToIndex(index, 'smooth');
    }
    viewport.elementRef.nativeElement.focus({ preventScroll: true });
}
