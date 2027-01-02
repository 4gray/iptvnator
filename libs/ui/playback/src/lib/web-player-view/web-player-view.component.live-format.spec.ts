import type { Mock } from 'vitest';
import { ClipboardModule } from '@angular/cdk/clipboard';
import {
    ComponentFixture,
    DeferBlockBehavior,
    TestBed,
} from '@angular/core/testing';
import { DestroyRef, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslateModule } from '@ngx-translate/core';
import { SourcePlaybackStatusService } from '@iptvnator/playback/data-access';
import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    type ExternalPlayerSession,
    type EmbeddedMpvSession,
    STORE_KEY,
    VideoPlayer,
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
import type { WebPlayerViewComponent as WebPlayerViewComponentInstance } from './web-player-view.component';

vi.doMock('video.js', () => ({ default: vi.fn() }));
vi.doMock('videojs-contrib-quality-levels', () => ({}));
vi.doMock('videojs-quality-selector-hls', () => ({}));

describe('WebPlayerViewComponent live format integration', () => {
    let WebPlayerViewComponent: typeof import('./web-player-view.component').WebPlayerViewComponent;
    let fixture: ComponentFixture<WebPlayerViewComponentInstance>;
    let component: WebPlayerViewComponentInstance;
    const storedSettings = { player: VideoPlayer.VideoJs };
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
        component = fixture.componentInstance;
        fixture.componentRef.setInput(
            'streamUrl',
            'https://example.com/live.m3u8'
        );
        fixture.componentRef.setInput('title', 'Recovery stream');
        fixture.componentRef.setInput('playbackSessionKey', 'content-a');
    });

    afterEach(() => fixture.destroy());

    it('routes waiting retries through the current binding, allowing another wait but ignoring retired outputs', async () => {
        await render();
        const current = () =>
            fixture.debugElement.query(By.directive(StubVjsPlayerComponent))
                .componentInstance as StubVjsPlayerComponent;
        const old = current();
        const before = component.reloadToken();
        old.retryRequested.emit();
        expect(component.reloadToken()).toBe(before + 1);
        old.retryRequested.emit();
        expect(component.reloadToken()).toBe(before + 1);
        await render();
        expect(component.vjsOptions()!.reloadToken).toBe(before + 1);
        current().retryRequested.emit();
        expect(component.reloadToken()).toBe(before + 2);
        await render();
        expect(component.vjsOptions()!.reloadToken).toBe(before + 2);
    });

    it('retries an ended stream once, without treating the replacement as ended', async () => {
        await render();
        const player = fixture.debugElement.query(
            By.directive(StubVjsPlayerComponent)
        ).componentInstance as StubVjsPlayerComponent;
        const before = component.reloadToken();
        expect(component.retryFailedPlayback()).toBe(false);
        player.playbackEnded.emit();
        expect(component.visiblePlaybackDiagnostic()).toBeNull();
        expect(component.retryFailedPlayback()).toBe(true);
        expect(component.reloadToken()).toBe(before + 1);
        await render();
        player.playbackEnded.emit();
        expect(component.retryFailedPlayback()).toBe(false);
        expect(component.reloadToken()).toBe(before + 1);
    });

    it('requires fresh playback confirmation after retrying the same source', async () => {
        const playback = {
            streamUrl: 'https://example.test/synthetic-live.m3u8',
            title: 'Synthetic Live',
            isLive: true,
        };
        fixture.componentRef.setInput('playback', playback);
        await render();
        const current = () =>
            fixture.debugElement.query(By.directive(StubVjsPlayerComponent))
                .componentInstance as StubVjsPlayerComponent;
        const report = { currentTime: 1, duration: 0, playing: true };
        const previous = current();
        previous.timeUpdate.emit(report);
        expect(component.hasStartedPlayback()).toBe(true);
        previous.playbackIssue.emit(networkIssue('videojs'));
        component.retryPlayback();
        expect(component.playback()).toBe(playback);
        expect(component.hasStartedPlayback()).toBe(false);
        await render();
        previous.timeUpdate.emit(report);
        expect(component.hasStartedPlayback()).toBe(false);
        current().timeUpdate.emit(report);
        expect(component.hasStartedPlayback()).toBe(true);
    });

    it('waits for embedded MPV to play again after a reconnect in the same session', async () => {
        const statuses = TestBed.inject(SourcePlaybackStatusService);
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/original.m3u8',
            title: 'Live',
            isLive: true,
            catalogIdentity: { type: 'live', id: 1, playlistId: 'active' },
        });
        fixture.componentRef.setInput(
            'playerOverride',
            VideoPlayer.EmbeddedMpv
        );
        await render();
        const currentPlayer = () =>
            fixture.debugElement.query(
                By.directive(StubEmbeddedMpvPlayerComponent)
            ).componentInstance as StubEmbeddedMpvPlayerComponent;
        const player = currentPlayer();
        const session: EmbeddedMpvSession = {
            id: 'synthetic-native-session',
            title: 'Synthetic Live',
            streamUrl: 'https://example.test/synthetic.ts',
            status: 'playing',
            positionSeconds: 1,
            durationSeconds: null,
            volume: 1,
            audioTracks: [],
            selectedAudioTrackId: null,
            subtitleTracks: [],
            selectedSubtitleTrackId: null,
            playbackSpeed: 1,
            aspectOverride: '',
            startedAt: '2026-04-04T10:00:00Z',
            updatedAt: '2026-04-04T10:00:00Z',
        };
        const report = { currentTime: 1, duration: 0, playing: true };
        const started = vi.fn();
        component.playbackStarted.subscribe(started);
        player.session.set({ ...session, status: 'error', error: 'HTTP 511' });
        await render();
        expect(statuses.statusOf('active')).toBe('failed');
        player.session.set(session);
        player.timeUpdate.emit(report);
        expect(component.hasStartedPlayback()).toBe(true);
        await render();
        expect(statuses.statusOf('active')).toBe('started');
        player.session.set({
            ...session,
            reconnect: {
                attempt: 1,
                maxAttempts: 3,
                nextAttemptAt: session.updatedAt,
            },
        });
        expect(component.hasStartedPlayback()).toBe(false);
        await render();
        expect(statuses.statusOf('active')).toBeUndefined();
        player.session.set({ ...session, status: 'loading' });
        expect(component.hasStartedPlayback()).toBe(false);
        await render();
        expect(statuses.statusOf('active')).toBeUndefined();
        player.session.set(session);
        player.timeUpdate.emit(report);
        expect(component.hasStartedPlayback()).toBe(true);
        expect(started).toHaveBeenCalledTimes(2);
        player.session.set({ ...session, status: 'paused' });
        await render();
        expect(statuses.statusOf('active')).toBe('started');
        player.session.set({ ...session, status: 'ended' });
        await render();
        expect(statuses.statusOf('active')).toBe('failed');

        // The same end event is normal for a movie on another source.
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.test/movie.mp4',
            title: 'Movie',
            isLive: false,
            catalogIdentity: { type: 'vod', id: 1, playlistId: 'movie' },
        });
        await render();
        currentPlayer().session.set({
            ...session,
            id: 'movie-session',
            status: 'ended',
        });
        await render();
        expect(statuses.statusOf('active')).toBeUndefined();
        expect(statuses.statusOf('movie')).toBeUndefined();
    });

    it.each([
        { input: 'streamUrl', value: 'https://example.com/new.m3u8' },
        { input: 'playbackSessionKey', value: 'content-b' },
        {
            input: 'playback',
            value: {
                streamUrl: 'https://example.com/new.m3u8',
                title: 'Another stream',
                isLive: true,
            },
        },
    ])(
        'ignores waiting retries after $input changes before rendering',
        async ({ input, value }) => {
            await render();
            const oldBinding = currentBinding();
            const before = component.reloadToken();
            fixture.componentRef.setInput(input, value);

            component.retryPlayback(oldBinding);

            expect(component.reloadToken()).toBe(before);
            await render();
            const replacement = currentBinding();
            expect(replacement).not.toBe(oldBinding);
            component.retryPlayback(replacement);
            expect(component.reloadToken()).toBe(before + 1);
        }
    );

    it('only reports the current source, retiring results on switch, retry and teardown', async () => {
        const statuses = TestBed.inject(SourcePlaybackStatusService);
        const play = (playlistId: string) =>
            fixture.componentRef.setInput('playback', {
                streamUrl: 'https://example.com/live.m3u8',
                title: 'Live',
                isLive: true,
                catalogIdentity: { type: 'live', id: 1, playlistId },
            });
        play('first');
        await render();
        const initial = currentBinding();
        expect(statuses.statusOf('first')).toBeUndefined();
        const player = fixture.debugElement.query(
            By.directive(StubVjsPlayerComponent)
        ).componentInstance as StubVjsPlayerComponent;
        player.timeUpdate.emit({ currentTime: 1, duration: 0, playing: true });
        await render();
        expect(statuses.statusOf('first')).toBe('started');
        play('second');
        await render();
        component.handlePlaybackIssue(networkIssue('videojs'), initial);
        await render();
        expect(statuses.statusOf('first')).toBeUndefined();
        expect(statuses.statusOf('second')).toBeUndefined();
        const issue = { ...networkIssue('videojs'), httpStatus: 404 };
        component.handlePlaybackIssue(issue, currentBinding());
        await render();
        expect(statuses.statusOf('second')).toBe('failed');
        component.retryPlayback();
        await render();
        expect(statuses.statusOf('second')).toBeUndefined();
        component.handlePlaybackIssue(issue, currentBinding());
        await render();
        expect(statuses.statusOf('second')).toBe('failed');
        fixture.destroy();
        expect(statuses.statusOf('second')).toBeUndefined();
    });

    it('attributes an archive failure without a catalog entry or watch history', async () => {
        const statuses = TestBed.inject(SourcePlaybackStatusService);
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://media.example/archive.m3u8',
            title: 'Archived programme',
            isLive: false,
            sourcePlaylistId: 'archive-owner',
        });
        await render();
        component.handlePlaybackIssue(
            { ...networkIssue('videojs'), httpStatus: 404 },
            currentBinding()
        );
        await render();
        expect(statuses.statusOf('archive-owner')).toBe('failed');
    });

    it('tries advertised TS once after initial terminal HLS HTTP failure', async () => {
        const statuses = TestBed.inject(SourcePlaybackStatusService);
        fixture.componentRef.setInput('playback', {
            catalogIdentity: { type: 'live', id: 1, playlistId: 'first' },
            streamUrl: 'https://example.com/live.m3u8',
            title: 'Live',
            isLive: true,
            liveAutoTsUrl: 'https://example.com/live.ts',
            headers: { 'User-Agent': 'fixture-agent' },
        });
        await render();
        const oldBinding = currentBinding();
        component.handlePlaybackIssue(
            { ...networkIssue('videojs'), httpStatus: 403 },
            oldBinding
        );
        await render();
        expect(component.resolvedPlayback().streamUrl).toBe(
            'https://example.com/live.ts'
        );
        expect(component.resolvedPlayback().headers).toEqual({
            'User-Agent': 'fixture-agent',
        });
        expect(component.selectedPlayer()).toBe(VideoPlayer.VideoJs);
        expect(statuses.statusOf('first')).toBeUndefined();
        const tsBinding = currentBinding();
        component.handlePlaybackIssue(networkIssue('videojs'), tsBinding);
        await render();
        expect(component.activeBinding()).toBe(tsBinding);
        expect(component.visiblePlaybackDiagnostic()).not.toBeNull();
        expect(statuses.statusOf('first')).toBe('failed');
        component.handlePlaybackIssue(networkIssue('videojs'), oldBinding);
        expect(component.activeBinding()).toBe(tsBinding);
    });

    it('uses actual playing output to suppress fallback after playback starts', async () => {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/live.m3u8',
            title: 'Live',
            isLive: true,
            liveAutoTsUrl: 'https://example.com/live.ts',
        });
        await render();
        const player = fixture.debugElement.query(
            By.directive(StubVjsPlayerComponent)
        ).componentInstance as StubVjsPlayerComponent;
        player.playbackStarted.emit();
        player.playbackIssue.emit({
            ...networkIssue('videojs'),
            httpStatus: 403,
        });
        await render();
        expect(component.resolvedPlayback().streamUrl).toBe(
            'https://example.com/live.m3u8'
        );
        expect(component.visiblePlaybackDiagnostic()).not.toBeNull();
    });

    it('destroys the previous transport before the TS header handoff', async () => {
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/live.m3u8',
            title: 'Live',
            isLive: true,
            liveAutoTsUrl: 'https://example.com/live.ts',
        });
        await render();
        const player = fixture.debugElement.query(
            By.directive(StubVjsPlayerComponent)
        );
        const events: string[] = [];
        player.injector
            .get(DestroyRef)
            .onDestroy(() => events.push('destroy-hls'));
        streamHeaders.apply.mockImplementationOnce(() => {
            events.push('ts-headers');
            return null;
        });
        (player.componentInstance as StubVjsPlayerComponent).playbackIssue.emit(
            { ...networkIssue('videojs'), httpStatus: 403 }
        );
        await render();
        expect(events).toEqual(['destroy-hls', 'ts-headers']);
    });

    it('ignores playing and failure from the old channel before the new render', async () => {
        await render();
        const oldBinding = currentBinding();
        fixture.componentRef.setInput(
            'playbackSessionKey',
            'another-playlist/channel'
        );
        fixture.componentRef.setInput('playback', {
            streamUrl: 'https://example.com/new.m3u8',
            title: 'Live',
            isLive: true,
            liveAutoTsUrl: 'https://example.com/new.ts',
        });
        component.handlePlaybackStarted(oldBinding);
        component.handlePlaybackIssue(
            { ...networkIssue('videojs'), httpStatus: 403 },
            oldBinding
        );
        await render();
        const binding = currentBinding();
        component.handlePlaybackIssue(
            { ...networkIssue('videojs'), httpStatus: 403 },
            binding
        );
        await render();
        expect(component.resolvedPlayback().streamUrl).toBe(
            'https://example.com/new.ts'
        );
    });

    function currentBinding() {
        const current = component.activeBinding();
        if (!current) throw new Error('Expected a mounted playback binding');
        return current;
    }

    async function render(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }
});
function networkIssue(player: 'videojs' | 'html5'): PlaybackDiagnostic {
    return {
        code: PlaybackDiagnosticCode.NetworkError,
        source: PlaybackDiagnosticSource.Vhs,
        sourceUrl: 'https://example.com/live.m3u8',
        container: 'm3u8',
        player,
        audioCodecs: [],
        videoCodecs: [],
    };
}
