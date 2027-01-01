import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { ParentalLockService } from '../parental-lock/parental-lock.service';
import { SettingsStore } from '../settings-store.service';
import { ChannelFramesService } from './channel-frames.service';
import {
    formatChannelFrameAge,
    injectChannelFrame,
} from './channel-frame-view';

jest.mock('./channel-frames.service', () => ({
    ChannelFramesService: class {},
}));

describe('injectChannelFrame', () => {
    const lab = signal(true);
    const active = signal(false);
    const everything = signal(false);
    const locks = { xtream: [] as number[], stalker: [], m3u: [] };
    const frame = {
        key: 'pl-1::sport 1',
        playlistId: 'pl-1',
        url: 'blob:frame-1',
        capturedAt: Date.now(),
        score: 10,
        bytes: 10,
    };
    const frameFor = jest.fn(() => frame);

    const lookup = () => {
        TestBed.configureTestingModule({
            providers: [
                { provide: SettingsStore, useValue: { channelFramesLab: lab } },
                { provide: ChannelFramesService, useValue: { frameFor } },
                {
                    provide: TranslateService,
                    useValue: { currentLang: 'en', defaultLang: 'en' },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        active,
                        withholdsEverything: everything,
                        locksFor: () => locks,
                    },
                },
            ],
        });
        return TestBed.runInInjectionContext(() => injectChannelFrame());
    };

    beforeEach(() => {
        TestBed.resetTestingModule();
        lab.set(true);
        active.set(false);
        everything.set(false);
        locks.xtream = [];
        frameFor.mockClear();
    });

    it('returns the frame with its age while the lab is on', () => {
        const shown = lookup()('pl-1', 'Sport 1');
        expect(shown?.url).toBe('blob:frame-1');
        expect(shown?.capturedLabel).toContain(',');
        expect(frameFor).toHaveBeenCalledWith('pl-1', 'Sport 1');
    });

    it('shows nothing while the lab is off', () => {
        lab.set(false);
        expect(lookup()('pl-1', 'Sport 1')).toBeNull();
    });

    it('withholds frames of a source with locked categories while locked', () => {
        const frameOf = lookup();
        active.set(true);
        expect(frameOf('pl-1', 'Sport 1')).not.toBeNull();
        locks.xtream = [7];
        expect(frameOf('pl-1', 'Sport 1')).toBeNull();
        locks.xtream = [];
        everything.set(true);
        expect(frameOf('pl-1', 'Sport 1')).toBeNull();
    });
});

describe('formatChannelFrameAge', () => {
    it('names the day and time up to yesterday, then only the days', () => {
        const now = new Date(2026, 11, 31, 12, 0).getTime();
        const today = new Date(2026, 11, 31, 9, 5).getTime();
        const earlier = new Date(2026, 11, 27, 9, 5).getTime();
        expect(formatChannelFrameAge(today, now, 'en')).toMatch(
            /^today, 09:05/
        );
        expect(formatChannelFrameAge(earlier, now, 'en')).toBe('4 days ago');
    });
});
