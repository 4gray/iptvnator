import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    ProviderCatchUpService,
    SCHEDULE_ONLY_NOTICE_KEY,
    WEB_CATCHUP_OFF_NOTICE_KEY,
} from './provider-catch-up.service';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';
import { SettingsStore } from './settings-store.service';

describe('ProviderCatchUpService', () => {
    const webXtreamCatchUp = signal(false);
    const runtime = { supportsProviderCatchUp: false, isPwa: true };

    function createService(): ProviderCatchUpService {
        TestBed.configureTestingModule({
            providers: [
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: SettingsStore, useValue: { webXtreamCatchUp } },
            ],
        });
        return TestBed.inject(ProviderCatchUpService);
    }

    beforeEach(() => {
        TestBed.resetTestingModule();
        webXtreamCatchUp.set(false);
        runtime.supportsProviderCatchUp = false;
        runtime.isPwa = true;
    });

    it('always offers catch-up on desktop', () => {
        runtime.supportsProviderCatchUp = true;
        runtime.isPwa = false;
        const service = createService();

        expect(service.enabled()).toBe(true);
        expect(service.offInWebVersion()).toBe(false);
        expect(service.archiveNoticeKey(true)).toBe(SCHEDULE_ONLY_NOTICE_KEY);
    });

    it('keeps catch-up off in the web version until the experimental switch is on', () => {
        const service = createService();

        expect(service.enabled()).toBe(false);
        expect(service.offInWebVersion()).toBe(true);
        expect(service.archiveNoticeKey(true)).toBe(WEB_CATCHUP_OFF_NOTICE_KEY);
        expect(service.archiveNoticeKey(false)).toBe(SCHEDULE_ONLY_NOTICE_KEY);

        webXtreamCatchUp.set(true);

        expect(service.enabled()).toBe(true);
        expect(service.offInWebVersion()).toBe(false);
        expect(service.archiveNoticeKey(true)).toBe(SCHEDULE_ONLY_NOTICE_KEY);
    });

    it('ignores the switch outside the web version', () => {
        runtime.isPwa = false;
        webXtreamCatchUp.set(true);
        const service = createService();

        expect(service.enabled()).toBe(false);
        expect(service.offInWebVersion()).toBe(false);
    });
});
