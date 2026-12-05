import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StorageMap } from '@ngx-pwa/local-storage';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { ANDROID_EXTERNAL_ACTION } from '../player-controls/android-external-action';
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
    it('resolves the Android action and the Embedded MPV move from the view', () => {
        const embeddedMpvMove = {} as WebPlayerEmbeddedMpvMove;
        const view = {
            androidExternalAvailable: signal(true),
            embeddedMpvMove,
            openAndroidExternal: jest.fn(),
        };
        TestBed.configureTestingModule({
            providers: provideWebPlayerView(() => view),
        });

        const action = TestBed.inject(ANDROID_EXTERNAL_ACTION);
        action.open();

        expect(action.available()).toBe(true);
        expect(view.openAndroidExternal).toHaveBeenCalledTimes(1);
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
