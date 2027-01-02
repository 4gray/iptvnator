import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { vi } from 'vitest';
import {
    ChannelFramesService,
    ParentalLockService,
    SettingsStore,
} from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { ChannelFramePosterComponent } from './channel-frame-poster.component';

const LIVE: ResolvedPortalPlayback = {
    streamUrl: 'https://example.com/live/news.m3u8',
    title: 'News',
    isLive: true,
    catalogIdentity: { playlistId: 'pl-1' },
} as unknown as ResolvedPortalPlayback;

describe('ChannelFramePosterComponent', () => {
    const lab = signal(true);
    const frameFor = vi.fn();

    const setup = (playback: ResolvedPortalPlayback | null) => {
        const host = document.createElement('div');
        TestBed.configureTestingModule({
            imports: [ChannelFramePosterComponent, TranslateModule.forRoot()],
            providers: [
                { provide: SettingsStore, useValue: { channelFramesLab: lab } },
                { provide: ChannelFramesService, useValue: { frameFor } },
                {
                    provide: ParentalLockService,
                    useValue: { active: signal(false) },
                },
            ],
        });
        const fixture = TestBed.createComponent(ChannelFramePosterComponent);
        fixture.componentRef.setInput('host', host);
        fixture.componentRef.setInput('playback', playback);
        fixture.detectChanges();
        return { fixture, host };
    };
    const poster = (el: HTMLElement) =>
        el.querySelector('[data-test-id="channel-frame-poster"]');

    beforeEach(() => {
        vi.useFakeTimers();
        lab.set(true);
        frameFor.mockReset().mockReturnValue({
            url: 'blob:frame',
            capturedAt: Date.now(),
        });
    });
    afterEach(() => vi.useRealTimers());

    it('shows the kept frame until the picture plays', () => {
        const { fixture, host } = setup(LIVE);
        expect(poster(fixture.nativeElement)).not.toBeNull();
        expect(frameFor).toHaveBeenCalledWith('pl-1', 'News');

        const canvas = document.createElement('canvas');
        canvas.setAttribute('data-embedded-mpv-frame', '');
        canvas.setAttribute('data-playing', '');
        canvas.width = 16;
        canvas.height = 9;
        host.appendChild(canvas);
        vi.advanceTimersByTime(300);
        fixture.detectChanges();
        expect(poster(fixture.nativeElement)).toBeNull();
    });

    it('gives up after the wait limit', () => {
        const { fixture } = setup(LIVE);
        vi.advanceTimersByTime(31_000);
        fixture.detectChanges();
        expect(poster(fixture.nativeElement)).toBeNull();
    });

    it('shows nothing with the lab off or for a film', () => {
        lab.set(false);
        expect(poster(setup(LIVE).fixture.nativeElement)).toBeNull();
        TestBed.resetTestingModule();
        lab.set(true);
        const film = { ...LIVE, isLive: false } as ResolvedPortalPlayback;
        expect(poster(setup(film).fixture.nativeElement)).toBeNull();
    });

    it('leaves when the engine shows its own error panel', () => {
        const { fixture, host } = setup(LIVE);
        const alert = document.createElement('div');
        alert.setAttribute('role', 'alert');
        host.appendChild(alert);
        vi.advanceTimersByTime(300);
        fixture.detectChanges();
        expect(poster(fixture.nativeElement)).toBeNull();
    });
});
