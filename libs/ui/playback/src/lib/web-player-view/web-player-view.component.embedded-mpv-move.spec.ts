import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { StorageMap } from '@ngx-pwa/local-storage';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { configureWebPlayerViewTest } from './web-player-view.spec-setup';
import {
    StubEmbeddedMpvPlayerComponent,
    StubVjsPlayerComponent,
} from './web-player-view.spec-stubs';

jest.unstable_mockModule('video.js', () => ({ default: jest.fn() }));
jest.unstable_mockModule('@yangkghjh/videojs-aspect-ratio-panel', () => ({}));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

type WebPlayerViewComponentInstance = InstanceType<
    typeof import('./web-player-view.component').WebPlayerViewComponent
>;

describe('WebPlayerViewComponent silent-audio move to Embedded MPV', () => {
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    const storageMap = {
        get: jest.fn(() => of({ player: VideoPlayer.VideoJs })),
        set: jest.fn(() => of(undefined)),
    };

    beforeEach(async () => {
        const { WebPlayerViewComponent } =
            await import('./web-player-view.component');
        await configureWebPlayerViewTest(WebPlayerViewComponent, [
            { provide: StorageMap, useValue: storageMap },
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsManagedExternalPlayers: false },
            },
        ]);
        fixture = TestBed.createComponent(WebPlayerViewComponent);
        fixture.componentRef.setInput('playbackSessionKey', 'movie-a');
        fixture.componentRef.setInput(
            'streamUrl',
            'https://media.example/movie/1001.mkv'
        );
        await render();
    });

    afterEach(() => fixture.destroy());

    async function render(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    function rendered(component: unknown): boolean {
        return (
            fixture.debugElement.query(By.directive(component as never)) !==
            null
        );
    }

    it('plays this video in Embedded MPV without saving the player', async () => {
        const settings = TestBed.inject(SettingsStore);
        expect(rendered(StubVjsPlayerComponent)).toBe(true);

        fixture.componentInstance.embeddedMpvMove.move(42);
        await render();

        expect(rendered(StubEmbeddedMpvPlayerComponent)).toBe(true);
        expect(settings.player()).toBe(VideoPlayer.VideoJs);
        expect(storageMap.set).not.toHaveBeenCalled();

        fixture.componentRef.setInput('playbackSessionKey', 'movie-b');
        fixture.componentRef.setInput(
            'streamUrl',
            'https://media.example/movie/1002.mkv'
        );
        await render();

        expect(rendered(StubEmbeddedMpvPlayerComponent)).toBe(false);
        expect(rendered(StubVjsPlayerComponent)).toBe(true);
    });
});
