import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    SCHEDULE_ONLY_NOTICE_KEY,
    SettingsStore,
    WEB_CATCHUP_OFF_NOTICE_KEY,
} from '@iptvnator/services';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    epgItem,
    sampleChannel,
    StubEpgTimelineComponent,
} from './live-stream-layout-stubs.spec-data';

/**
 * Xtream catch-up in the web version (browser PWA, self-hosted Docker): off
 * by default with a notice that names the experimental setting, on once the
 * setting is switched on.
 */
describe('LiveStreamLayoutComponent catch-up in the web version', () => {
    let fixture: ComponentFixture<LiveStreamLayoutComponent>;
    let component: LiveStreamLayoutComponent;
    const { epgItems, runtime, restoreElectron, xtreamStore } =
        setupLiveStreamLayoutNativeFixture();
    const webXtreamCatchUp = signal(false);

    beforeEach(() => {
        runtime.supportsProviderCatchUp = false;
        Object.assign(runtime, { isPwa: true });
        webXtreamCatchUp.set(false);
        Object.assign(TestBed.inject(SettingsStore), { webXtreamCatchUp });
        fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        epgItems.set([epgItem('Morning News', -1, 0)]);
        component.playLive(sampleChannel);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        restoreElectron();
    });

    const timeline = () =>
        fixture.debugElement.query(By.directive(StubEpgTimelineComponent))
            .componentInstance as StubEpgTimelineComponent;

    it('points the notice to the experimental setting while catch-up is off', () => {
        expect(component.archivePlaybackAvailable()).toBe(false);
        expect(component.archiveDownloadsAvailable()).toBe(false);
        expect(timeline().archivePlaybackAvailable()).toBe(false);
        expect(timeline().archiveNoticeKey()).toBe(WEB_CATCHUP_OFF_NOTICE_KEY);
    });

    it('keeps the provider notice for a channel without an archive', () => {
        const scheduleOnly = { ...sampleChannel, tv_archive: 0 };
        xtreamStore.selectedItem.set(scheduleOnly);
        component.playLive(scheduleOnly);
        fixture.detectChanges();

        expect(timeline().archiveNoticeKey()).toBe(SCHEDULE_ONLY_NOTICE_KEY);
    });

    it('offers archive playback once the experimental setting is on', () => {
        webXtreamCatchUp.set(true);
        fixture.detectChanges();

        expect(component.archivePlaybackAvailable()).toBe(true);
        expect(timeline().archivePlaybackAvailable()).toBe(true);
        expect(timeline().archiveNoticeKey()).toBe(SCHEDULE_ONLY_NOTICE_KEY);
    });
});
