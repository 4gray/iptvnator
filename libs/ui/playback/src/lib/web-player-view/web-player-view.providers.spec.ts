import { TestBed } from '@angular/core/testing';
import { StorageMap } from '@ngx-pwa/local-storage';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import {
    ANDROID_PLAYBACK_ACTIONS,
    type AndroidPlaybackActions,
} from '../player-controls/android-playback-actions';
import {
    WEB_PLAYER_EMBEDDED_MPV_MOVE,
    type WebPlayerEmbeddedMpvMove,
} from './web-player-embedded-mpv-move';
import { configureWebPlayerViewTest } from './web-player-view.spec-setup';
import { provideWebPlayerView } from './web-player-view.providers';

jest.unstable_mockModule('video.js', () => ({ default: jest.fn() }));
jest.unstable_mockModule('@yangkghjh/videojs-aspect-ratio-panel', () => ({}));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

describe('provideWebPlayerView', () => {
    it('resolves the Android menu and the Embedded MPV move from the view', () => {
        const embeddedMpvMove = {} as WebPlayerEmbeddedMpvMove;
        const androidMenu = {} as AndroidPlaybackActions;
        TestBed.configureTestingModule({
            providers: provideWebPlayerView(() => ({
                androidMenu,
                embeddedMpvMove,
            })),
        });

        expect(TestBed.inject(ANDROID_PLAYBACK_ACTIONS)).toBe(androidMenu);
        expect(TestBed.inject(WEB_PLAYER_EMBEDDED_MPV_MOVE)).toBe(
            embeddedMpvMove
        );
    });

    it('hands the mounted view’s move to the players in its template', async () => {
        const { WebPlayerViewComponent } =
            await import('./web-player-view.component');
        await configureWebPlayerViewTest(WebPlayerViewComponent, [
            {
                provide: StorageMap,
                useValue: {
                    get: jest.fn(() => of({ player: VideoPlayer.VideoJs })),
                    set: jest.fn(() => of(undefined)),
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
