import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { ChannelFramesService, SettingsStore } from '@iptvnator/services';
import {
    formatChannelFrameAge,
    injectDashboardChannelFrames,
} from './dashboard-channel-frames';

describe('formatChannelFrameAge', () => {
    const now = new Date(2026, 11, 14, 20, 30).getTime();

    it('names today and yesterday with the time', () => {
        expect(
            formatChannelFrameAge(
                new Date(2026, 11, 14, 9, 5).getTime(),
                now,
                'de'
            )
        ).toBe('heute, 09:05');
        expect(
            formatChannelFrameAge(
                new Date(2026, 11, 13, 21, 48).getTime(),
                now,
                'de'
            )
        ).toBe('gestern, 21:48');
    });

    it('counts older days without the time', () => {
        expect(
            formatChannelFrameAge(
                new Date(2026, 11, 10, 21, 48).getTime(),
                now,
                'en'
            )
        ).toBe('4 days ago');
    });
});

describe('injectDashboardChannelFrames', () => {
    const enabled = signal(true);
    const frameFor = jest.fn();

    const setup = () => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { channelFrameCovers: enabled },
                },
                { provide: ChannelFramesService, useValue: { frameFor } },
                {
                    provide: TranslateService,
                    useValue: { currentLang: 'en', defaultLang: 'en' },
                },
            ],
        });
        return TestBed.runInInjectionContext(() =>
            injectDashboardChannelFrames()
        );
    };

    beforeEach(() => {
        enabled.set(true);
        frameFor.mockReset().mockReturnValue({
            url: 'blob:frame',
            capturedAt: Date.now(),
        });
    });

    it('returns the stored frame of a live channel', () => {
        const frameOf = setup();
        expect(
            frameOf({ type: 'live', playlist_id: 'pl-1', title: 'News' })?.url
        ).toBe('blob:frame');
        expect(frameFor).toHaveBeenCalledWith('pl-1', 'News');
    });

    it('ignores titles and the switched-off setting', () => {
        const frameOf = setup();
        expect(
            frameOf({ type: 'movie', playlist_id: 'pl-1', title: 'Film' })
        ).toBeNull();
        enabled.set(false);
        expect(
            frameOf({ type: 'live', playlist_id: 'pl-1', title: 'News' })
        ).toBeNull();
    });
});
