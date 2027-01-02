import type { Mock } from 'vitest';
import { STREAM_HEAD_READER } from './stream-head-reader';
import type { StreamHead } from './stream-head';
import { ClipboardModule } from '@angular/cdk/clipboard';
import {
    ComponentFixture,
    DeferBlockBehavior,
    TestBed,
} from '@angular/core/testing';
import { signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslateModule } from '@ngx-translate/core';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { FiniteStreamsService } from '@iptvnator/playback/data-access';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    type ExternalPlayerSession,
    STORE_KEY,
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { VodSourceRowComponent } from '@iptvnator/ui/components';
import { of } from 'rxjs';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import {
    StubArtPlayerComponent,
    StubChannelFramePosterComponent,
    StubEmbeddedMpvPlayerComponent,
    StubSecondStreamComponent,
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
    StubVjsPlayerComponent,
} from './web-player-view.spec-stubs';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import type { VideoPlayerOptions } from '../vjs-player/vjs-player.types';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';

vi.doMock('video.js', () => ({ default: vi.fn() }));
vi.doMock('videojs-contrib-quality-levels', () => ({}));
vi.doMock('videojs-quality-selector-hls', () => ({}));

describe('WebPlayerViewComponent engine sniff integration', () => {
    let WebPlayerViewComponent: typeof import('./web-player-view.component').WebPlayerViewComponent;
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    const storedSettings = { player: VideoPlayer.VideoJs };
    let sniffReader: Mock<
        (
            ...args: [ResolvedPortalPlayback, AbortSignal]
        ) => Promise<StreamHead | null>
    >;
    const storage = {
        get: vi.fn((key: string) =>
            of(key === STORE_KEY.Settings ? storedSettings : undefined)
        ),
    };
    let runtime: { supportsManagedExternalPlayers: boolean };
    let activeExternalSession: ReturnType<
        typeof signal<ExternalPlayerSession | null>
    >;
    let closeExternalSession: Mock<
        (...args: [ExternalPlayerSession]) => Promise<void>
    >;
    let holdHeaderHandoff: boolean;
    let headerResolvers: Array<(stillCurrent: boolean) => void>;
    let headerRejectors: Array<(reason?: unknown) => void>;
    const streamHeaders = {
        apply: vi.fn(
            () =>
                (holdHeaderHandoff
                    ? new Promise<boolean>((resolve, reject) => {
                          headerResolvers.push(resolve);
                          headerRejectors.push(reject);
                      })
                    : null) as Promise<boolean> | null
        ),
        clear: vi.fn(),
    };

    beforeAll(async () => {
        ({ WebPlayerViewComponent } =
            await import('./web-player-view.component'));
    });

    beforeEach(async () => {
        runtime = { supportsManagedExternalPlayers: true };
        activeExternalSession = signal<ExternalPlayerSession | null>(null);
        closeExternalSession = vi.fn(async (session) => {
            activeExternalSession.set({
                ...session,
                status: 'closed',
                canClose: false,
                updatedAt: '2026-08-08T10:00:02.000Z',
            });
        });
        holdHeaderHandoff = false;
        headerResolvers = [];
        headerRejectors = [];
        streamHeaders.apply.mockClear();
        streamHeaders.clear.mockClear();
        await TestBed.configureTestingModule({
            deferBlockBehavior: DeferBlockBehavior.Playthrough,
            imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: STREAM_HEAD_READER,
                    useValue: (
                        playback: ResolvedPortalPlayback,
                        signal: AbortSignal
                    ) => sniffReader(playback, signal),
                },
                { provide: StorageMap, useValue: storage },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                {
                    provide: ElectronStreamHeadersService,
                    useValue: streamHeaders,
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showCaptions: () => false,
                        webPlayerSharedControls: () => false,
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession: activeExternalSession,
                        visibleSession: activeExternalSession,
                        dismissActiveSession: vi.fn(),
                        closeSession: closeExternalSession,
                    },
                },
            ],
        })
            .overrideComponent(WebPlayerViewComponent, {
                set: {
                    imports: [
                        ClipboardModule,
                        MatButtonModule,
                        MatIconModule,
                        MatTooltipModule,
                        PlaybackDiagnosticPanelComponent,
                        StubArtPlayerComponent,
                        StubChannelFramePosterComponent,
                        StubEmbeddedMpvPlayerComponent,
                        StubSecondStreamComponent,
                        StubFullscreenChannelPanelComponent,
                        StubHtmlVideoPlayerComponent,
                        StubVjsPlayerComponent,
                        TranslateModule,
                        VodSourceRowComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(WebPlayerViewComponent);
        fixture.componentRef.setInput(
            'streamUrl',
            'https://example.com/live.m3u8'
        );
        fixture.componentRef.setInput('title', 'Recovery stream');
        fixture.componentRef.setInput('playbackSessionKey', 'content-a');
    });

    afterEach(() => fixture.destroy());

    const extensionless = 'https://example.com/live/user/pass/1';
    let answer: (head: StreamHead | null) => void;

    beforeEach(() => {
        sniffReader = vi.fn<
            (
                ...args: [ResolvedPortalPlayback, AbortSignal]
            ) => Promise<StreamHead | null>
        >(() => new Promise((done) => (answer = done)));
    });

    function unsupportedContainer(): PlaybackDiagnostic {
        return {
            ...mediaIssue('videojs'),
            code: PlaybackDiagnosticCode.UnsupportedContainer,
            source: PlaybackDiagnosticSource.MpegTs,
            sourceUrl: extensionless,
            container: 'mp2t',
            mimeType: 'video/mp2t',
        };
    }

    it('restarts Video.js with the engine the stream bytes name', async () => {
        setPlayback({ streamUrl: extensionless, isLive: true });
        await render();
        expect((vjs().options() as VideoPlayerOptions).sources?.[0]?.type).toBe(
            'video/mp2t'
        );

        vjs().playbackIssue.emit(unsupportedContainer());
        fixture.detectChanges();
        expect(sniffReader).toHaveBeenCalledTimes(1);
        expect(query('playback-diagnostic-banner')).toBeNull();

        answer({ head: new TextEncoder().encode('#EXTM3U\n') });
        await render();
        await render();

        expect((vjs().options() as VideoPlayerOptions).sources?.[0]).toEqual({
            src: extensionless,
            type: 'application/x-mpegURL',
        });
        expect(query('playback-diagnostic-banner')).toBeNull();
    });

    it('reopens an assumed live stream as VOD once its length is known', async () => {
        setPlayback({
            streamUrl: extensionless,
            isLive: true,
            isLiveAssumed: true,
        });
        await render();
        vjs().playbackIssue.emit(unsupportedContainer());
        answer({ head: new TextEncoder().encode('#EXTM3U\n') });
        await render();
        await render();
        const tick = { currentTime: 1, duration: 734, playing: true };

        vjs().timeUpdate.emit(tick);
        await render();
        expect(vjs().options()).toMatchObject({ isLive: true });

        vjs().timeUpdate.emit({ ...tick, finiteSource: true });
        await render();
        // The engine learned from the bytes survives the corrected mode.
        expect(vjs().options()).toMatchObject({
            isLive: false,
            sources: [{ type: 'application/x-mpegURL' }],
        });

        const player = vjs();
        TestBed.inject(FiniteStreamsService).report(
            'https://example.com/other-film',
            5400
        );
        await render();
        expect(vjs()).toBe(player);
    });

    it('keeps a stream live when its owner knows that it is', async () => {
        setPlayback({ isLive: true });
        await render();

        vjs().timeUpdate.emit({
            currentTime: 1,
            duration: 734,
            playing: true,
            finiteSource: true,
        });
        await render();

        expect(vjs().options()).toMatchObject({ isLive: true });
    });

    it('shows the original diagnostic when the bytes confirm the engine', async () => {
        setPlayback({ streamUrl: extensionless, isLive: true });
        await render();
        const player = vjs();

        player.playbackIssue.emit(unsupportedContainer());
        fixture.detectChanges();
        expect(query('playback-diagnostic-banner')).toBeNull();

        const ts = new Uint8Array(188 * 3);
        ts[0] = ts[188] = ts[376] = 0x47;
        answer({ head: ts });
        await render();
        await render();

        expect(vjs()).toBe(player);
        expect(query('playback-diagnostic-banner')).not.toBeNull();
        expect(sniffReader).toHaveBeenCalledTimes(1);
    });

    it('continues HLS with HEVC video in HTML5 and never offers Video.js back', async () => {
        await render();

        vjs().hevcSegmentsFound.emit();
        await render();

        const html5 = fixture.debugElement.query(
            By.directive(StubHtmlVideoPlayerComponent)
        ).componentInstance as StubHtmlVideoPlayerComponent;
        expect(query('stub-vjs-player')).toBeNull();
        expect(query('playback-diagnostic-banner')).toBeNull();
        expect(storedSettings.player).toBe(VideoPlayer.VideoJs);

        html5.playbackIssue.emit(mediaIssue('html5'));
        await render();
        expect(query('playback-fallback-mpv')).not.toBeNull();
        expect(query('playback-recommendation-videojs')).toBeNull();
    });

    it('stays in Video.js when HTML5 has already failed for this video', async () => {
        fixture.componentRef.setInput(
            'playerOverride',
            VideoPlayer.Html5Player
        );
        await render();
        (
            fixture.debugElement.query(
                By.directive(StubHtmlVideoPlayerComponent)
            ).componentInstance as StubHtmlVideoPlayerComponent
        ).playbackIssue.emit(mediaIssue('html5'));
        await render();
        query('playback-recommendation-videojs')?.click();
        await render();

        const player = vjs();
        player.hevcSegmentsFound.emit();
        await render();
        expect(vjs()).toBe(player);
    });

    async function render(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    function setPlayback(overrides: Partial<ResolvedPortalPlayback>): void {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/live.m3u8',
            title: 'Recovery stream',
            isLive: false,
            ...overrides,
        });
    }

    function vjs(): StubVjsPlayerComponent {
        return fixture.debugElement.query(By.directive(StubVjsPlayerComponent))
            .componentInstance as StubVjsPlayerComponent;
    }

    function query(testId: string): HTMLElement | null {
        return fixture.nativeElement.querySelector(
            `[data-test-id="${testId}"]`
        );
    }
});

function mediaIssue(player: 'videojs' | 'html5'): PlaybackDiagnostic {
    return {
        code: PlaybackDiagnosticCode.MediaDecodeError,
        source: PlaybackDiagnosticSource.Vhs,
        sourceUrl: 'https://example.com/live.m3u8',
        container: 'm3u8',
        mimeType: 'application/x-mpegURL',
        player,
        audioCodecs: [],
        videoCodecs: [],
    };
}
