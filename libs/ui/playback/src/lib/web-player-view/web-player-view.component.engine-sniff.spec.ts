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
    StubEmbeddedMpvPlayerComponent,
    StubSecondStreamComponent,
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
    StubVjsPlayerComponent,
} from './web-player-view.spec-stubs';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import type { VideoPlayerOptions } from '../vjs-player/vjs-player.types';
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';

jest.unstable_mockModule('video.js', () => ({ default: jest.fn() }));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

describe('WebPlayerViewComponent engine sniff integration', () => {
    let WebPlayerViewComponent: typeof import('./web-player-view.component').WebPlayerViewComponent;
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    const storedSettings = { player: VideoPlayer.VideoJs };
    let sniffReader: jest.Mock<
        Promise<StreamHead | null>,
        [ResolvedPortalPlayback, AbortSignal]
    >;
    const storage = {
        get: jest.fn((key: string) =>
            of(key === STORE_KEY.Settings ? storedSettings : undefined)
        ),
    };
    let runtime: { supportsManagedExternalPlayers: boolean };
    let activeExternalSession: ReturnType<
        typeof signal<ExternalPlayerSession | null>
    >;
    let closeExternalSession: jest.Mock<Promise<void>, [ExternalPlayerSession]>;
    let holdHeaderHandoff: boolean;
    let headerResolvers: Array<(stillCurrent: boolean) => void>;
    let headerRejectors: Array<(reason?: unknown) => void>;
    const streamHeaders = {
        apply: jest.fn(
            () =>
                (holdHeaderHandoff
                    ? new Promise<boolean>((resolve, reject) => {
                          headerResolvers.push(resolve);
                          headerRejectors.push(reject);
                      })
                    : null) as Promise<boolean> | null
        ),
        clear: jest.fn(),
    };

    beforeAll(async () => {
        ({ WebPlayerViewComponent } =
            await import('./web-player-view.component'));
    });

    beforeEach(async () => {
        runtime = { supportsManagedExternalPlayers: true };
        activeExternalSession = signal<ExternalPlayerSession | null>(null);
        closeExternalSession = jest.fn(async (session) => {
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
                        dismissActiveSession: jest.fn(),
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
        sniffReader = jest.fn<
            Promise<StreamHead | null>,
            [ResolvedPortalPlayback, AbortSignal]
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

    const LIMIT = 'PLAYBACK_DIAGNOSTICS.CONNECTION_LIMIT_REACHED';
    const banner = () => query('playback-diagnostic-banner')?.textContent;

    function failEpisodeStart(
        evidence: Partial<PlaybackDiagnostic> = {}
    ): void {
        vjs().playbackIssue.emit({
            ...mediaIssue('videojs'),
            code: PlaybackDiagnosticCode.UnknownPlaybackError,
            source: PlaybackDiagnosticSource.Native,
            sourceUrl: 'https://example.com/series/user/pass/7.mp4',
            container: 'mp4',
            mimeType: 'video/mp4',
            ...evidence,
        });
        fixture.detectChanges();
    }

    /** An episode fails to start, and the stream read meets the limit. */
    async function refuseEpisode(
        whileReading: () => void = () => undefined
    ): Promise<void> {
        setPlayback({
            streamUrl: 'https://example.com/series/user/pass/7.mp4',
        });
        await render();
        failEpisodeStart();
        expect(banner()).toBeUndefined();
        whileReading();
        answer({ connectionLimitReached: true });
        await render();
        await render();
    }

    it('names a confirmed connection limit until the next attempt', async () => {
        const failures: PlaybackDiagnosticCode[] = [];
        fixture.componentInstance.playbackFailed.subscribe((code) =>
            failures.push(code)
        );
        await refuseEpisode();
        expect(banner()).toContain(`${LIMIT}.TITLE`);
        expect(banner()).toContain(`${LIMIT}.DESCRIPTION`);
        expect(banner()).not.toContain('FAILURE_TITLE');

        // The engine repeats its own startup error for the same attempt.
        failEpisodeStart();
        failEpisodeStart();
        expect(banner()).toContain(`${LIMIT}.TITLE`);
        expect(sniffReader).toHaveBeenCalledTimes(1);
        expect(failures).toEqual([PlaybackDiagnosticCode.NetworkError]);

        // A retry starts over: it reads again and shows what is true then.
        query('playback-retry')?.click();
        await render();
        expect(banner()).toBeUndefined();
        failEpisodeStart();
        expect(sniffReader).toHaveBeenCalledTimes(2);
        answer(null);
        await render();
        await render();
        expect(banner()).toContain('PLAYBACK_DIAGNOSTICS.INLINE_FAILURE_TITLE');
        expect(banner()).not.toContain(LIMIT);
    });

    it.each([
        ['a decode failure', PlaybackDiagnosticCode.MediaDecodeError, {}],
        [
            'an HTTP status',
            PlaybackDiagnosticCode.NetworkError,
            { httpStatus: 404 },
        ],
    ])(
        'replaces a confirmed connection limit when the engine then reports %s',
        async (_, code, evidence) => {
            const failures: PlaybackDiagnosticCode[] = [];
            fixture.componentInstance.playbackFailed.subscribe((failed) =>
                failures.push(failed)
            );
            await refuseEpisode();

            // The engine reloaded by itself and met something else.
            failEpisodeStart({ code, ...evidence });

            expect(banner()).toBeDefined();
            expect(banner()).not.toContain(LIMIT);
            expect(failures).toEqual([
                PlaybackDiagnosticCode.NetworkError,
                code,
            ]);
            expect(sniffReader).toHaveBeenCalledTimes(1);
        }
    );

    it('drops a connection limit confirmed after playback started', async () => {
        // The engine reconnected by itself while the stream was being read.
        await refuseEpisode(() => {
            vjs().playbackIssue.emit(null);
            vjs().playbackStarted.emit();
        });
        expect(banner()).toBeUndefined();
        expect(vjs()).toBeDefined();
    });

    it('clears a confirmed connection limit once playback starts', async () => {
        await refuseEpisode();
        expect(banner()).toContain(`${LIMIT}.TITLE`);

        vjs().playbackIssue.emit(null);
        await render();
        expect(banner()).toBeUndefined();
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
