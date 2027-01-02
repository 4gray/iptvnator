import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { StorageMap } from '@ngx-pwa/local-storage';
import { SourcePlaybackStatusService } from '@iptvnator/playback/data-access';
import {
    InlinePlaybackPlayer,
    classifyNativePlaybackIssue,
    createPlaybackSourceMetadata,
} from '@iptvnator/playback/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import type { VideoPlayerOptions } from '../vjs-player/vjs-player.types';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import { STREAM_HEAD_READER } from './stream-head-reader';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';
import { configureWebPlayerViewTest } from './web-player-view.spec-setup';
import { StubVjsPlayerComponent } from './web-player-view.spec-stubs';

vi.doMock('video.js', () => ({ default: vi.fn() }));
vi.doMock('videojs-contrib-quality-levels', () => ({}));
vi.doMock('videojs-quality-selector-hls', () => ({}));

describe('WebPlayerViewComponent cross-origin retry and start over', () => {
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    const originalElectron = window.electron;

    beforeEach(async () => {
        window.electron = {
            setUserAgent: vi.fn(),
        } as unknown as typeof window.electron;
        const { WebPlayerViewComponent } =
            await import('./web-player-view.component');
        await configureWebPlayerViewTest(WebPlayerViewComponent, [
            { provide: STREAM_HEAD_READER, useValue: null },
            { provide: StorageMap, useValue: { get: () => of(undefined) } },
            { provide: RuntimeCapabilitiesService, useValue: {} },
            {
                provide: ElectronStreamHeadersService,
                useValue: { apply: () => null, clear: vi.fn() },
            },
            {
                provide: SettingsStore,
                useValue: {
                    player: () => VideoPlayer.VideoJs,
                    showCaptions: () => false,
                    webPlayerSharedControls: () => false,
                },
            },
        ]);
        fixture = TestBed.createComponent(WebPlayerViewComponent);
        const streamUrl = 'https://provider.example/movie/1.mkv';
        fixture.componentRef.setInput('streamUrl', streamUrl);
        fixture.componentRef.setInput('playbackSessionKey', 'movie-1');
        fixture.componentRef.setInput('startTime', 60);
        fixture.componentRef.setInput('playback', {
            streamUrl,
            title: 'Synthetic movie',
            catalogIdentity: { type: 'vod', id: 1, playlistId: 'movie-source' },
            startTime: 60,
            isLive: false,
        });
        await settle();
    });

    afterEach(() => {
        fixture.destroy();
        window.electron = originalElectron;
    });

    async function settle(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    const vjs = (): StubVjsPlayerComponent =>
        fixture.debugElement.query(By.directive(StubVjsPlayerComponent))
            .componentInstance;
    const options = () => vjs().options() as VideoPlayerOptions;
    const banner = () =>
        fixture.nativeElement.querySelector(
            '[data-test-id="playback-diagnostic-banner"]'
        );
    const failure = classifyNativePlaybackIssue(
        { code: 2, message: 'Synthetic range failure' },
        createPlaybackSourceMetadata({
            url: 'https://provider.example/movie/1.mkv',
            player: InlinePlaybackPlayer.VideoJs,
        })
    );

    it('retries a failed movie once with CORS from the failed position', async () => {
        expect(options().crossOrigin).toBeUndefined();
        vjs().timeUpdate.emit({
            currentTime: 600,
            duration: 5000,
            playing: false,
        });

        vjs().playbackIssue.emit(failure);
        await settle();

        expect(banner()).toBeNull();
        expect(options().crossOrigin).toBe('anonymous');
        expect(vjs().startTime()).toBe(600);

        vjs().playbackIssue.emit(failure);
        await settle();
        expect(banner()).not.toBeNull();
    });

    it('starts over from zero, also from the error screen', async () => {
        const statuses = TestBed.inject(SourcePlaybackStatusService);
        expect(vjs().startTime()).toBe(60);
        const first = vjs();
        fixture.componentInstance.startOver();
        await settle();
        expect(vjs()).not.toBe(first);
        expect(vjs().startTime()).toBe(0);

        vjs().timeUpdate.emit({
            currentTime: 900,
            duration: 5000,
            playing: true,
        });
        vjs().playbackIssue.emit(failure);
        await settle();
        expect(statuses.statusOf('movie-source')).toBeUndefined();
        vjs().playbackIssue.emit(failure);
        await settle();
        expect(banner()).not.toBeNull();
        expect(statuses.statusOf('movie-source')).toBe('failed');

        fixture.componentInstance.startOver();
        await settle();
        expect(statuses.statusOf('movie-source')).toBeUndefined();
        expect(banner()).toBeNull();
        expect(vjs().startTime()).toBe(0);
    });
});
