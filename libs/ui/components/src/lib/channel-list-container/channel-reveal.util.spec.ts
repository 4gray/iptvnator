import type { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { scrollChannelViewportToIndex } from './channel-reveal.util';

describe('scrollChannelViewportToIndex', () => {
    it.each([
        { index: 10, itemSize: 50, height: 300, offset: 375 },
        { index: 1, itemSize: 50, height: 300, offset: 0 },
        { index: 10, itemSize: 50, height: 0, offset: null },
        { index: 10, itemSize: 0, height: 300, offset: null },
    ])(
        'centers or falls back and preserves focus scroll ($index/$itemSize/$height)',
        ({ index, itemSize, height, offset }) => {
            const viewport = {
                checkViewportSize: jest.fn(),
                getViewportSize: jest.fn(() => height),
                scrollToOffset: jest.fn(),
                scrollToIndex: jest.fn(),
                elementRef: { nativeElement: { focus: jest.fn() } },
            };
            scrollChannelViewportToIndex(
                viewport as unknown as CdkVirtualScrollViewport,
                index,
                itemSize
            );
            expect(viewport.checkViewportSize).toHaveBeenCalledTimes(1);
            if (offset === null) {
                expect(viewport.scrollToIndex).toHaveBeenCalledWith(
                    index,
                    'smooth'
                );
                expect(viewport.scrollToOffset).not.toHaveBeenCalled();
            } else {
                expect(viewport.scrollToOffset).toHaveBeenCalledWith(
                    offset,
                    'smooth'
                );
                expect(viewport.scrollToIndex).not.toHaveBeenCalled();
            }
            expect(
                viewport.elementRef.nativeElement.focus
            ).toHaveBeenCalledWith({ preventScroll: true });
        }
    );
});
