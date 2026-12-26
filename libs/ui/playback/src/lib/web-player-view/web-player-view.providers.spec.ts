import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StorageMap } from '@ngx-pwa/local-storage';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    type ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import {
    ANDROID_PLAYBACK_ACTIONS,
    type AndroidPlaybackActions,
} from '../player-controls/android-playback-actions';
import { PLAYER_SERIES_KEY } from '../player-controls/series-track-choice';
import { LIVE_SUBTITLE_HOST } from '../live-subtitles/live-subtitle-host';
import {
    WEB_PLAYER_EMBEDDED_MPV_MOVE,
    type WebPlayerEmbeddedMpvMove,
} from './web-player-embedded-mpv-move';
import { configureWebPlayerViewTest } from './web-player-view.spec-setup';
import { provideWebPlayerView } from './web-player-view.providers';

vi.doMock('video.js', () => ({ default: vi.fn() }));
vi.doMock('videojs-contrib-quality-levels', () => ({}));
vi.doMock('videojs-quality-selector-hls', () => ({}));

describe('provideWebPlayerView', () => {
    it('resolves the Android menu, the Embedded MPV move, the subtitle host and the series from the view', () => {
        const liveSubtitleHost = { reloadReadable: () => false };
        const embeddedMpvMove = {} as WebPlayerEmbeddedMpvMove;
        const androidMenu = {} as AndroidPlaybackActions;
        const resolvedPlayback = signal<ResolvedPortalPlayback>({
            streamUrl: 'https://example.com/episode.mkv',
            title: 'Episode',
            contentInfo: {
                playlistId: 'playlist',
                contentXtreamId: 5,
                contentType: 'episode',
                seriesXtreamId: 7,
            },
        });
        TestBed.configureTestingModule({
            providers: provideWebPlayerView(() => ({
                androidMenu,
                embeddedMpvMove,
                recovery: { crossOriginRetry: liveSubtitleHost },
                resolvedPlayback,
            })),
        });

        expect(TestBed.inject(ANDROID_PLAYBACK_ACTIONS)).toBe(androidMenu);
        expect(TestBed.inject(WEB_PLAYER_EMBEDDED_MPV_MOVE)).toBe(
            embeddedMpvMove
        );
        expect(TestBed.inject(LIVE_SUBTITLE_HOST)).toBe(liveSubtitleHost);
        const seriesKey = TestBed.inject(PLAYER_SERIES_KEY);
        expect(seriesKey()).toBe('["shared","playlist",7]');
        resolvedPlayback.update((playback) => ({
            ...playback,
            contentInfo: undefined,
        }));
        expect(seriesKey()).toBeNull();
    });

    it('hands the mounted view’s move to the players in its template', async () => {
        const { WebPlayerViewComponent } =
            await import('./web-player-view.component');
        await configureWebPlayerViewTest(WebPlayerViewComponent, [
            {
                provide: StorageMap,
                useValue: {
                    get: vi.fn(() => of({ player: VideoPlayer.VideoJs })),
                    set: vi.fn(() => of(undefined)),
                },
            },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsManagedExternalPlayers: false },
            },
        ]);
        const fixture = TestBed.createComponent(WebPlayerViewComponent);
        fixture.componentRef.setInput('playbackSessionKey', 'movie');
        fixture.componentRef.setInput(
            'streamUrl',
            'https://example.com/movie.mkv'
        );

        expect(
            fixture.debugElement.injector.get(WEB_PLAYER_EMBEDDED_MPV_MOVE)
        ).toBe(fixture.componentInstance.embeddedMpvMove);
        fixture.destroy();
    });
});
