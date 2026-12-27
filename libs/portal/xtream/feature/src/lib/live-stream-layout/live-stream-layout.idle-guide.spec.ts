import { TestBed } from '@angular/core/testing';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import { sampleChannel } from './live-stream-layout-stubs.spec-data';

/** The programme guide opened before any channel plays. */
describe('LiveStreamLayoutComponent guide without a playing channel', () => {
    const { portalPlayer, restoreElectron, xtreamStore } =
        setupLiveStreamLayoutNativeFixture();

    afterEach(() => restoreElectron());

    it.each([true, false])(
        'opens the grid without a player (embedded: %s)',
        (embedded) => {
            portalPlayer.isEmbeddedPlayer.set(embedded);
            const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
            const { guide } = fixture.componentInstance;
            const element: HTMLElement = fixture.nativeElement;
            fixture.detectChanges();

            guide.open();
            fixture.detectChanges();

            expect(element.querySelector('app-epg-guide')).not.toBeNull();
            expect(
                element.querySelector('app-epg-guide-now-playing')?.textContent
            ).toContain('CHANNELS.SELECT_CHANNEL_TITLE');
            expect(element.querySelector('app-web-player-view')).toBeNull();
            expect(xtreamStore.openPlayer).not.toHaveBeenCalled();

            guide.close();
            fixture.detectChanges();
            expect(element.querySelector('app-epg-guide')).toBeNull();
            fixture.destroy();
        }
    );

    it('keeps the same grid when the first channel starts', () => {
        portalPlayer.isEmbeddedPlayer.set(true);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        const element: HTMLElement = fixture.nativeElement;
        fixture.detectChanges();
        fixture.componentInstance.guide.open();
        fixture.detectChanges();
        const grid = element.querySelector('app-epg-guide');

        fixture.componentInstance.playLive(sampleChannel, true);
        fixture.detectChanges();

        expect(element.querySelector('app-epg-guide')).toBe(grid);
        expect(element.querySelector('app-web-player-view')).not.toBeNull();
        expect(fixture.componentInstance.guide.idle()).toBe(false);
        fixture.destroy();
    });
});
