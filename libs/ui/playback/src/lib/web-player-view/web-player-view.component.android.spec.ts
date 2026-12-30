import type { Mock } from 'vitest';
import { STREAM_HEAD_READER } from './stream-head-reader';
import { AndroidPlayerMenuComponent } from './android-player-menu.component';

import {
    ComponentFixture,
    TestBed,
    DeferBlockBehavior,
} from '@angular/core/testing';
import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { OverlayContainer } from '@angular/cdk/overlay';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import { MatButtonModule } from '@angular/material/button';
import { StorageMap } from '@ngx-pwa/local-storage';
import { firstValueFrom, of } from 'rxjs';
import {
    TranslateModule,
    TranslatePipe,
    TranslateService,
} from '@ngx-translate/core';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { PLAYBACK_ACTIVITY_EVENTS } from '@iptvnator/services/activity-events';
import { SourcePlaybackStatusService } from '@iptvnator/playback/data-access';
import {
    classifyNativePlaybackIssue,
    classifyVhsPlaybackIssue,
    createPlaybackSourceMetadata,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import {
    StubArtPlayerComponent,
    StubEmbeddedMpvPlayerComponent,
    StubFullscreenChannelPanelComponent,
    StubHtmlVideoPlayerComponent,
    StubVjsPlayerComponent,
} from './web-player-view.spec-stubs';
import type { WebPlayerViewComponent as WebPlayerView } from './web-player-view.component';

vi.doMock('video.js', () => ({ default: vi.fn() }));
vi.doMock('videojs-contrib-quality-levels', () => ({}));
vi.doMock('videojs-quality-selector-hls', () => ({}));

const prepareWebEngine = vi.fn<(...args: [VideoPlayer]) => Promise<void>>();
vi.doMock('./web-player-engine-preparation', () => ({
    prepareWebPlaybackEngine: prepareWebEngine,
}));

describe('Android TV playback handoff and recovery', () => {
    let fixture: ComponentFixture<WebPlayerView>;
    let postMessage: Mock;
    let beginActivity: Mock<() => Promise<void>>;
    const playback = {
        streamUrl: 'https://media.example.test/synthetic-channel.m3u8',
        title: 'Synthetic channel',
        isLive: true,
    };
    const expiringPlayback = { ...playback, requiresFreshStreamUrl: true };

    beforeEach(async () => {
        prepareWebEngine.mockReset().mockResolvedValue(undefined);
        postMessage = vi.fn();
        beginActivity = vi.fn().mockResolvedValue(undefined);
        Object.assign(window, {
            TvShell: { postMessage },
            iptvnatorAndroidPlaybackEnabled: true,
        });
        const { WebPlayerViewComponent } =
            await import('./web-player-view.component');
        await TestBed.configureTestingModule({
            deferBlockBehavior: DeferBlockBehavior.Playthrough,
            imports: [WebPlayerViewComponent, TranslateModule.forRoot()],
            providers: [
                // These specs pin the first failure's diagnostic; engine
                // sniffing has its own spec.
                { provide: STREAM_HEAD_READER, useValue: null },
                {
                    provide: PLAYBACK_ACTIVITY_EVENTS,
                    useValue: { begin: beginActivity, active: () => true },
                },
                {
                    provide: StorageMap,
                    useValue: {
                        get: () => of({ player: VideoPlayer.VideoJs }),
                        set: () => of(undefined),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsManagedExternalPlayers: false },
                },
            ],
        })
            .overrideComponent(WebPlayerViewComponent, {
                set: {
                    imports: [
                        MatButtonModule,
                        MatMenuModule,
                        AndroidPlayerMenuComponent,
                        PlaybackDiagnosticPanelComponent,
                        TranslatePipe,
                        StubArtPlayerComponent,
                        StubEmbeddedMpvPlayerComponent,
                        StubFullscreenChannelPanelComponent,
                        StubHtmlVideoPlayerComponent,
                        StubVjsPlayerComponent,
                    ],
                    schemas: [CUSTOM_ELEMENTS_SCHEMA],
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(WebPlayerViewComponent);
        fixture.componentRef.setInput(
            'playbackSessionKey',
            'synthetic-session'
        );
        fixture.componentRef.setInput('playback', playback);
        fixture.componentRef.setInput('streamUrl', playback.streamUrl);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture?.destroy();
        Reflect.deleteProperty(window, 'TvShell');
        Reflect.deleteProperty(window, 'iptvnatorAndroidPlaybackEnabled');
    });

    it('updates the native player action when the app language changes', async () => {
        const translate = TestBed.inject(TranslateService);
        const open = () =>
            TestBed.inject(OverlayContainer)
                .getContainerElement()
                .querySelector('[data-tv-native-playback]')?.textContent;
        translate.setTranslation('en', {
            PLAYBACK_DIAGNOSTICS: {
                ACTION_OPEN_BUILT_IN_PLAYER: 'Open in built-in player',
            },
        });
        translate.setTranslation('fr', {
            PLAYBACK_DIAGNOSTICS: {
                ACTION_OPEN_BUILT_IN_PLAYER: 'Ouvrir dans le lecteur intégré',
            },
        });
        await firstValueFrom(translate.use('en'));
        fixture.detectChanges();
        fixture.nativeElement.querySelector('[data-tv-player-menu]').click();
        fixture.detectChanges();
        expect(open()).toContain('Open in built-in player');
        await firstValueFrom(translate.use('fr'));
        fixture.detectChanges();
        expect(open()).toContain('Ouvrir dans le lecteur intégré');
    });

    const action = (key: string) =>
        (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
            `[data-tv-recovery-action="${key}"]`
        );
    const primary = () =>
        (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
            '[data-tv-recovery-primary]'
        );
    function report(code: PlaybackDiagnosticCode): void {
        reportIssue({
            code,
            source: PlaybackDiagnosticSource.Hls,
            sourceUrl: fixture.componentInstance.resolvedPlayback().streamUrl,
            player: 'videojs',
            container: 'hls',
            audioCodecs: [],
            videoCodecs: [],
        });
    }
    const playbackCommands = () =>
        postMessage.mock.calls
            .map(([message]) => JSON.parse(message)[0])
            .filter((command) => command !== 'checkExternalPlayback');

    function reportIssue(issue: PlaybackDiagnostic): void {
        const component = fixture.componentInstance;
        const binding = component.activeBinding();
        if (!binding) throw new Error('Expected an active web player');
        component.handlePlaybackIssue(issue, binding);
        fixture.detectChanges();
    }
    function replyToExternalCheck(available: boolean, id?: string): void {
        const request = postMessage.mock.calls
            .map(([message]) => JSON.parse(message))
            .reverse()
            .find(([command]) => command === 'checkExternalPlayback');
        window.dispatchEvent(
            new CustomEvent('iptvnator:android-external-playback', {
                detail: { id: id ?? request?.[1], available },
            })
        );
        fixture.detectChanges();
    }

    async function settleFreshLink(): Promise<void> {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        await fixture.whenStable();
        fixture.detectChanges();
    }

    it('checks the external player from a plain HTTP host', () => {
        const descriptor = Object.getOwnPropertyDescriptor(
            crypto,
            'randomUUID'
        );
        Object.defineProperty(crypto, 'randomUUID', {
            configurable: true,
            value: undefined,
        });
        try {
            report(PlaybackDiagnosticCode.UnsupportedCodec);
            expect(
                JSON.parse(postMessage.mock.lastCall?.[0] as string)
            ).toEqual([
                'checkExternalPlayback',
                expect.stringMatching(/^[a-f0-9-]{36}$/),
                playback.streamUrl,
            ]);
            replyToExternalCheck(true);
            expect(action('external')).not.toBeNull();
        } finally {
            if (descriptor)
                Object.defineProperty(crypto, 'randomUUID', descriptor);
            else Reflect.deleteProperty(crypto, 'randomUUID');
        }
    });

    it('offers the Android chooser during playback without a diagnostic', () => {
        replyToExternalCheck(true);
        const trigger = fixture.nativeElement.querySelector(
            '[data-tv-player-menu]'
        );
        expect(trigger).not.toBeNull();
        trigger.click();
        fixture.detectChanges();
        const external = TestBed.inject(OverlayContainer)
            .getContainerElement()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="android-choose-player"]'
            );
        expect(external).not.toBeNull();
        external!.click();
        expect(JSON.parse(postMessage.mock.lastCall?.[0] as string)).toEqual([
            'chooseExternalPlayback',
            playback.streamUrl,
            playback.title,
        ]);
    });

    it('keeps the menu available when Media3 is disabled and links to settings', () => {
        Object.assign(window, { iptvnatorAndroidPlaybackEnabled: false });
        window.dispatchEvent(
            new CustomEvent('iptvnator:android-playback-availability')
        );
        fixture.detectChanges();
        const trigger = fixture.nativeElement.querySelector(
            '[data-tv-player-menu]'
        );
        expect(trigger).not.toBeNull();
        trigger.click();
        fixture.detectChanges();
        const settings = TestBed.inject(OverlayContainer)
            .getContainerElement()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="android-enable-built-in"]'
            );
        expect(settings).not.toBeNull();
        settings!.click();
        expect(JSON.parse(postMessage.mock.lastCall?.[0] as string)).toEqual([
            'openSettings',
            'playback',
        ]);
        postMessage.mockClear();
        Object.assign(window, { iptvnatorAndroidPlaybackEnabled: true });
        window.dispatchEvent(
            new CustomEvent('iptvnator:android-playback-availability')
        );
        fixture.detectChanges();
        expect(fixture.componentInstance.androidMenu.builtInStatus()).toBe(
            'ready'
        );
        expect(
            postMessage.mock.calls.some(
                ([message]) => JSON.parse(message)[0] === 'playNative'
            )
        ).toBe(false);
    });

    it('explains a missing external app without disabling Media3', () => {
        replyToExternalCheck(false);
        fixture.nativeElement.querySelector('[data-tv-player-menu]').click();
        fixture.detectChanges();
        const menu = TestBed.inject(OverlayContainer).getContainerElement();
        expect(
            menu.querySelector<HTMLButtonElement>(
                '[data-test-id="android-choose-player"]'
            )?.disabled
        ).toBe(true);
        expect(menu.textContent).toContain(
            'PLAYBACK_DIAGNOSTICS.ANDROID_NO_PLAYER'
        );
        expect(
            menu.querySelector<HTMLButtonElement>('[data-tv-native-playback]')
                ?.disabled
        ).toBe(false);
    });

    it('finishes checking when the stream URL exceeds the bridge limit', () => {
        fixture.componentRef.setInput('playback', {
            ...playback,
            streamUrl: `${playback.streamUrl}?synthetic=${'x'.repeat(65_536)}`,
        });
        fixture.detectChanges();
        expect(fixture.componentInstance.androidMenu.externalStatus()).toBe(
            'missing'
        );
    });

    it('blocks both manual handoffs for protected playback', () => {
        fixture.componentRef.setInput('playback', {
            ...playback,
            drm: { licenseType: 'clearkey', supported: true, clearKeys: {} },
        });
        fixture.detectChanges();
        postMessage.mockClear();
        const actions = fixture.componentInstance.androidMenu;
        expect(actions.builtInStatus()).toBe('unsupported');
        expect(actions.externalStatus()).toBe('unsupported');
        actions.openBuiltIn();
        actions.openSettings();
        actions.openExternal();
        fixture.detectChanges();
        expect(postMessage).not.toHaveBeenCalled();
    });

    it('shows one panel with Media3 focused and a directly available chooser', () => {
        report(PlaybackDiagnosticCode.UnsupportedCodec);
        replyToExternalCheck(true);
        expect(primary()).toBe(action('builtIn'));
        expect(document.activeElement).toBe(primary());
        expect(
            fixture.nativeElement.querySelector('[data-tv-player-menu]')
        ).toBeNull();
        expect(fixture.nativeElement.querySelector('details')?.open).toBe(
            false
        );

        action('external')?.click();
        expect(JSON.parse(postMessage.mock.lastCall?.[0] as string)).toEqual([
            'chooseExternalPlayback',
            playback.streamUrl,
            playback.title,
        ]);

        action('builtIn')?.click();
        fixture.detectChanges();
        const [, id] = JSON.parse(postMessage.mock.lastCall?.[0] as string);
        window.dispatchEvent(
            new CustomEvent('iptvnator:android-playback-result', {
                detail: {
                    id,
                    result: { failed: true, positionMs: 0, durationMs: 0 },
                },
            })
        );
        fixture.detectChanges();
        expect(primary()).toBe(action('external'));
        expect(document.activeElement).toBe(primary());
        expect(action('builtIn')).toBeNull();
    });

    const movie = {
        ...playback,
        isLive: false,
        catalogIdentity: { type: 'vod', playlistId: 'movie', id: 1 },
    };

    it.each(['failed', 'started'] as const)(
        'replaces web playback status with the manual Media3 result (%s)',
        (outcome) => {
            const statuses = TestBed.inject(SourcePlaybackStatusService);
            const player = fixture.componentInstance;
            fixture.componentRef.setInput('playback', movie);
            fixture.detectChanges();
            player.handleTimeUpdate(
                { currentTime: 1, duration: 20, playing: true },
                player.renderedApplications()[0]
            );
            fixture.detectChanges();
            expect(statuses.statusOf('movie')).toBe('started');
            player.androidMenu.openBuiltIn();
            fixture.detectChanges();
            expect(statuses.statusOf('movie')).toBeUndefined();
            const [, id] = JSON.parse(postMessage.mock.lastCall?.[0] as string);
            const result = { [outcome]: true, positionMs: 0, durationMs: 0 };
            window.dispatchEvent(
                new CustomEvent('iptvnator:android-playback-result', {
                    detail: { id, result },
                })
            );
            fixture.detectChanges();
            expect(statuses.statusOf('movie')).toBe(outcome);
        }
    );

    it('keeps web recovery after Media3 plays part of a VOD item', () => {
        const statuses = TestBed.inject(SourcePlaybackStatusService);
        fixture.componentRef.setInput('playback', movie);
        fixture.detectChanges();
        report(PlaybackDiagnosticCode.UnsupportedCodec);
        replyToExternalCheck(true);
        expect(statuses.statusOf('movie')).toBe('failed');
        action('builtIn')?.click();
        fixture.detectChanges();
        const [, id] = JSON.parse(postMessage.mock.lastCall?.[0] as string);

        window.dispatchEvent(
            new CustomEvent('iptvnator:android-playback-result', {
                detail: {
                    id,
                    result: {
                        started: true,
                        playedMs: 2000,
                        positionMs: 6000,
                        durationMs: 20000,
                    },
                },
            })
        );
        fixture.detectChanges();

        expect(statuses.statusOf('movie')).toBe('started');
        expect(action('external')).toBeTruthy();
        expect(action('return')).toBeTruthy();
        expect(fixture.componentInstance.effectiveStartTime()).toBe(6);
    });

    it.each([
        ['failed', { failed: true, positionMs: 0, durationMs: 0 }],
        ['rejected', null],
    ])(
        'keeps the manual menu focused and explains a %s Media3 handoff',
        async (_label, result) => {
            fixture.componentRef.setInput('playback', expiringPlayback);
            fixture.componentRef.setInput('resolveFreshLivePlayback', {
                available: () => true,
                resolve: async () => expiringPlayback,
            });
            fixture.detectChanges();
            const host = fixture.nativeElement as HTMLElement;
            const trigger = host.querySelector<HTMLButtonElement>(
                '[data-tv-player-menu]'
            )!;
            const menu = TestBed.inject(OverlayContainer).getContainerElement();
            trigger.focus();
            trigger.click();
            fixture.detectChanges();
            menu.querySelector<HTMLButtonElement>(
                '[data-tv-native-playback]'
            )!.click();
            fixture.detectChanges();
            await settleFreshLink();
            const [, id] = JSON.parse(postMessage.mock.lastCall?.[0] as string);
            expect(host.querySelector('[data-tv-player-menu]')).toBe(trigger);
            expect(trigger.getAttribute('aria-disabled')).toBe('true');

            window.dispatchEvent(
                new CustomEvent('iptvnator:android-playback-result', {
                    detail: { id, result },
                })
            );
            fixture.detectChanges();

            expect(trigger.getAttribute('aria-disabled')).toBeNull();
            expect(document.activeElement).toBe(trigger);
            expect(
                host.querySelector(
                    '[data-test-id="playback-diagnostic-banner"]'
                )
            ).toBeNull();
            expect(
                host
                    .querySelector(
                        '[data-test-id="android-playback-link-status"]'
                    )
                    ?.textContent?.trim()
            ).toBe('TWO_STREAMS.PLAY_ERROR');
            expect(host.textContent).toContain(
                'PLAYBACK_DIAGNOSTICS.ACTION_RETURN_TO_WEB_PLAYER'
            );
        }
    );

    it('prioritizes reconnect on a network failure', () => {
        report(PlaybackDiagnosticCode.NetworkError);
        replyToExternalCheck(true);
        expect(primary()).toBe(action('reconnect'));
        expect(action('external')).toBeNull();
        expect(action('builtIn')).toBeTruthy();
    });

    it('suspends the web engine and sends only the freshly resolved URL and headers to Media3', async () => {
        const renewed = {
            ...expiringPlayback,
            streamUrl: 'https://media.example.test/renewed.m3u8',
            headers: { Authorization: 'Bearer synthetic' },
        };
        let finish!: (value: typeof renewed) => void;
        const resolveFresh = vi.fn(
            () =>
                new Promise<typeof renewed>((resolve) => {
                    finish = resolve;
                })
        );
        fixture.componentRef.setInput('playback', expiringPlayback);
        fixture.componentRef.setInput('resolveFreshLivePlayback', {
            available: () => true,
            resolve: resolveFresh,
        });
        fixture.detectChanges();
        report(PlaybackDiagnosticCode.UnsupportedCodec);

        const button = action('builtIn')!;
        button.click();
        button.click();
        fixture.detectChanges();

        expect(fixture.componentInstance.renderedApplications()).toHaveLength(
            0
        );
        expect(resolveFresh).toHaveBeenCalledTimes(1);
        expect(
            postMessage.mock.calls.map(([message]) => JSON.parse(message)[0])
        ).not.toContain('playNative');
        expect(action('return')?.getAttribute('aria-disabled')).toBeNull();
        finish(renewed);
        await settleFreshLink();

        expect(JSON.parse(postMessage.mock.lastCall?.[0] as string)).toEqual([
            'playNative',
            expect.any(String),
            expect.objectContaining({
                url: renewed.streamUrl,
                headers: renewed.headers,
                requiresFreshStreamUrl: true,
            }),
        ]);
    });

    it('offers another Media3 attempt after a failed link request', async () => {
        const resolveFresh = vi
            .fn<() => Promise<typeof expiringPlayback>>()
            .mockRejectedValueOnce(new Error('synthetic link failure'))
            .mockResolvedValueOnce(expiringPlayback);
        fixture.componentRef.setInput('playback', expiringPlayback);
        fixture.componentRef.setInput('resolveFreshLivePlayback', {
            available: () => true,
            resolve: resolveFresh,
        });
        fixture.detectChanges();
        report(PlaybackDiagnosticCode.UnsupportedCodec);

        action('builtIn')!.click();
        fixture.detectChanges();
        await settleFreshLink();

        expect(
            postMessage.mock.calls.map(([message]) => JSON.parse(message)[0])
        ).not.toContain('playNative');
        expect(
            fixture.componentInstance.recoveryActions.androidLinkStatus()
        ).toBe('PORTALS.PLAYBACK_ERROR');
        action('builtIn')!.click();
        fixture.detectChanges();
        await settleFreshLink();

        expect(resolveFresh).toHaveBeenCalledTimes(2);
        expect(JSON.parse(postMessage.mock.lastCall?.[0] as string)[0]).toBe(
            'playNative'
        );
    });

    it('renews the web link when enabling parental controls interrupts Media3', async () => {
        const available = signal(true);
        const renewed = {
            ...expiringPlayback,
            streamUrl: 'https://media.example.test/parental-web-recovery.m3u8',
        };
        let finishNative!: (value: typeof expiringPlayback) => void;
        const resolve = vi
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise<typeof expiringPlayback>((finish) => {
                        finishNative = finish;
                    })
            )
            .mockResolvedValueOnce(renewed);
        fixture.componentRef.setInput('playback', expiringPlayback);
        fixture.componentRef.setInput('resolveFreshLivePlayback', {
            available,
            resolve,
        });
        fixture.detectChanges();
        report(PlaybackDiagnosticCode.UnsupportedCodec);
        const builtIn = action('builtIn');
        expect(builtIn).not.toBeNull();
        builtIn?.click();
        fixture.detectChanges();
        expect(resolve).toHaveBeenCalledTimes(1);

        available.set(false);
        await TestBed.inject(SettingsStore).updateSettings({
            parentalLockEnabled: true,
        });
        fixture.detectChanges();
        finishNative(expiringPlayback);
        await settleFreshLink();
        expect(resolve).toHaveBeenCalledTimes(1);
        const component = fixture.componentInstance;
        expect(component.renderedApplications()).toHaveLength(0);

        available.set(true);
        await settleFreshLink();
        expect(resolve).toHaveBeenCalledTimes(2);
        expect(component.resolvedPlayback()).toEqual(renewed);
        expect(component.renderedApplications()).toHaveLength(1);
        expect(playbackCommands()).toEqual(['stopNative']);
    });

    it('ignores a link that arrives after changing channels', async () => {
        let finish!: (value: typeof expiringPlayback) => void;
        const resolveFresh = () =>
            new Promise<typeof expiringPlayback>((resolve) => {
                finish = resolve;
            });
        fixture.componentRef.setInput('playback', expiringPlayback);
        fixture.componentRef.setInput('resolveFreshLivePlayback', {
            available: () => true,
            resolve: resolveFresh,
        });
        fixture.detectChanges();
        report(PlaybackDiagnosticCode.UnsupportedCodec);
        action('builtIn')!.click();
        fixture.detectChanges();

        fixture.componentRef.setInput(
            'playbackSessionKey',
            'synthetic-next-channel'
        );
        fixture.detectChanges();
        finish(expiringPlayback);
        await settleFreshLink();
        expect(
            postMessage.mock.calls.some(
                ([message]) => JSON.parse(message)[0] === 'playNative'
            )
        ).toBe(false);
    });

    it('keeps the active web engine mounted when the next channel is tuning', () => {
        const available = signal(true);
        const resolve = vi.fn().mockResolvedValue(expiringPlayback);
        fixture.componentRef.setInput('playback', expiringPlayback);
        fixture.componentRef.setInput('resolveFreshLivePlayback', {
            available,
            resolve,
        });
        fixture.detectChanges();
        report(PlaybackDiagnosticCode.UnsupportedCodec);
        const builtIn = action('builtIn')!;

        available.set(false);
        builtIn.click();
        fixture.detectChanges();

        expect(action('builtIn')).toBeNull();
        expect(fixture.componentInstance.androidPlayback.suspended()).toBe(
            false
        );
        expect(fixture.componentInstance.renderedApplications()).toHaveLength(
            1
        );
        expect(resolve).not.toHaveBeenCalled();
        expect(playbackCommands()).toEqual([]);

        available.set(true);
        fixture.detectChanges();
        expect(action('builtIn')).not.toBeNull();
    });

    it.each([
        ['a malformed link', { ...expiringPlayback, streamUrl: 'http://' }],
        ['a canceled request without a new tune', null],
    ])('can retry web recovery after %s', async (_label, firstResult) => {
        await TestBed.inject(SettingsStore).updateSettings({
            parentalLockEnabled: true,
        });
        const renewed = {
            ...expiringPlayback,
            streamUrl: 'https://media.example.test/synthetic-web.m3u8',
        };
        const resolveFresh = vi
            .fn()
            .mockResolvedValueOnce(firstResult)
            .mockResolvedValueOnce(renewed);
        fixture.componentRef.setInput('playback', expiringPlayback);
        fixture.componentRef.setInput('resolveFreshLivePlayback', {
            available: () => true,
            resolve: resolveFresh,
        });
        fixture.detectChanges();
        report(PlaybackDiagnosticCode.UnsupportedCodec);

        const announcement = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '[data-test-id="android-playback-link-announcement"][role="status"]'
            );
        const status = announcement();
        expect(status?.textContent?.trim()).toBe('');

        action('retry')!.click();
        fixture.detectChanges();
        expect(announcement()).toBe(status);
        expect(status?.textContent?.trim()).toBe('LOADING');
        expect(action('return')?.getAttribute('aria-disabled')).toBe('true');
        await settleFreshLink();

        expect(announcement()).toBe(status);
        expect(status?.textContent?.trim()).toBe('PORTALS.PLAYBACK_ERROR');
        expect(action('return')?.getAttribute('aria-disabled')).toBeNull();
        expect(
            fixture.componentInstance.recoveryActions.androidLinkStatus()
        ).toBe('PORTALS.PLAYBACK_ERROR');
        expect(fixture.componentInstance.resolvedPlayback()).toEqual(
            expiringPlayback
        );
        expect(fixture.componentInstance.renderedApplications()).toHaveLength(
            0
        );

        action('return')!.click();
        fixture.detectChanges();
        await settleFreshLink();

        expect(fixture.componentInstance.resolvedPlayback()).toEqual(renewed);
        expect(fixture.componentInstance.androidPlayback.suspended()).toBe(
            false
        );
    });

    it.each([false, true])(
        'holds Retry before the first Media3 handoff (new channel: %s)',
        async (replacesChannel) => {
            const available = signal(true);
            const renewed = {
                ...expiringPlayback,
                streamUrl: 'https://media.example.test/retried-channel.m3u8',
            };
            const resolve = vi.fn().mockResolvedValue(renewed);
            fixture.componentRef.setInput('playback', expiringPlayback);
            fixture.componentRef.setInput('resolveFreshLivePlayback', {
                available,
                resolve,
            });
            fixture.detectChanges();
            report(PlaybackDiagnosticCode.UnsupportedCodec);

            available.set(false);
            const retry = action('retry');
            expect(retry).not.toBeNull();
            retry?.click();
            retry?.click();
            await settleFreshLink();
            const component = fixture.componentInstance;
            expect(resolve).not.toHaveBeenCalled();
            expect(component.renderedApplications()).toHaveLength(1);

            if (replacesChannel) {
                fixture.componentRef.setInput(
                    'playbackSessionKey',
                    'synthetic-new-channel'
                );
                fixture.componentRef.setInput('playback', playback);
            }
            available.set(true);
            await settleFreshLink();
            expect(resolve).toHaveBeenCalledTimes(replacesChannel ? 0 : 1);
            expect(component.resolvedPlayback()).toEqual(
                replacesChannel ? playback : renewed
            );
            expect(playbackCommands()).toEqual([]);
        }
    );

    it('renews the retained channel with parental controls when the replacement tune fails', async () => {
        await TestBed.inject(SettingsStore).updateSettings({
            parentalLockEnabled: true,
        });
        const available = signal(true);
        const selectionRevision = signal(0);
        const renewed = {
            ...expiringPlayback,
            streamUrl: 'https://media.example.test/retained-channel.m3u8',
        };
        let discard!: (playback: null) => void;
        const resolve = vi
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise<null>((finish) => {
                        discard = finish;
                    })
            )
            .mockResolvedValueOnce(renewed);
        fixture.componentRef.setInput('playback', expiringPlayback);
        fixture.componentRef.setInput('resolveFreshLivePlayback', {
            available,
            selectionRevision,
            resolve,
        });
        fixture.detectChanges();
        report(PlaybackDiagnosticCode.UnsupportedCodec);

        action('retry')!.click();
        fixture.detectChanges();
        await settleFreshLink();
        available.set(false);
        selectionRevision.set(1);
        discard(null);
        await settleFreshLink();
        expect(resolve).toHaveBeenCalledTimes(1);

        available.set(true);
        await settleFreshLink();
        expect(resolve).toHaveBeenCalledTimes(2);
        expect(fixture.componentInstance.resolvedPlayback()).toEqual(renewed);
        expect(fixture.componentInstance.androidPlayback.suspended()).toBe(
            false
        );
        expect(playbackCommands()).toEqual([]);
    });

    it.each([
        ['return', false],
        ['disable', false],
        ['return', true],
    ] as const)(
        'holds queued web recovery for %s until the tune settles (new channel: %s)',
        async (trigger, replacesChannel) => {
            const available = signal(true);
            const renewed = {
                ...expiringPlayback,
                streamUrl: 'https://media.example.test/queued-web-channel.m3u8',
            };
            const resolve = vi
                .fn()
                .mockResolvedValueOnce(expiringPlayback)
                .mockResolvedValueOnce(renewed);
            fixture.componentRef.setInput('playback', expiringPlayback);
            fixture.componentRef.setInput('resolveFreshLivePlayback', {
                available,
                resolve,
            });
            fixture.detectChanges();
            report(PlaybackDiagnosticCode.UnsupportedCodec);

            action('builtIn')!.click();
            fixture.detectChanges();
            await settleFreshLink();
            const [, id] = JSON.parse(postMessage.mock.lastCall?.[0] as string);
            window.dispatchEvent(
                new CustomEvent('iptvnator:android-playback-result', {
                    detail: {
                        id,
                        result: { started: true, positionMs: 0, durationMs: 0 },
                    },
                })
            );
            fixture.detectChanges();

            available.set(false);
            if (trigger === 'disable') {
                Object.assign(window, {
                    iptvnatorAndroidPlaybackEnabled: false,
                });
                window.dispatchEvent(
                    new Event('iptvnator:android-playback-availability')
                );
            } else {
                action('return')!.click();
            }
            await settleFreshLink();
            expect(resolve).toHaveBeenCalledTimes(1);

            if (replacesChannel) {
                fixture.componentRef.setInput(
                    'playbackSessionKey',
                    'synthetic-new-channel'
                );
                fixture.componentRef.setInput('playback', playback);
            }
            available.set(true);
            await settleFreshLink();
            expect(resolve).toHaveBeenCalledTimes(replacesChannel ? 1 : 2);
            expect(fixture.componentInstance.resolvedPlayback()).toEqual(
                replacesChannel ? playback : renewed
            );
            expect(fixture.componentInstance.androidPlayback.suspended()).toBe(
                false
            );
        }
    );

    it.each([VideoPlayer.Html5Player, VideoPlayer.ArtPlayer])(
        'prepares the saved engine before renewal and applies the latest preference (%s)',
        async (latestPlayer) => {
            const renewed = {
                ...expiringPlayback,
                streamUrl:
                    'https://media.example.test/synthetic-saved-engine.m3u8',
            };
            let resolveWeb!: (playback: typeof renewed) => void;
            const resolve = vi
                .fn()
                .mockResolvedValueOnce(expiringPlayback)
                .mockImplementationOnce(
                    () =>
                        new Promise<typeof renewed>((resolve) => {
                            resolveWeb = resolve;
                        })
                )
                .mockResolvedValueOnce(renewed);
            fixture.componentRef.setInput('playback', expiringPlayback);
            fixture.componentRef.setInput('resolveFreshLivePlayback', {
                available: () => true,
                resolve,
            });
            fixture.detectChanges();
            report(PlaybackDiagnosticCode.UnsupportedCodec);

            action('builtIn')!.click();
            fixture.detectChanges();
            await settleFreshLink();
            const [, id] = JSON.parse(postMessage.mock.lastCall?.[0] as string);
            window.dispatchEvent(
                new CustomEvent('iptvnator:android-playback-result', {
                    detail: {
                        id,
                        result: { started: true, positionMs: 0, durationMs: 0 },
                    },
                })
            );
            fixture.detectChanges();

            await TestBed.inject(SettingsStore).updateSettings({
                player: VideoPlayer.Html5Player,
            });
            let finishPreparing!: () => void;
            prepareWebEngine.mockImplementationOnce(
                () =>
                    new Promise<void>((finish) => {
                        finishPreparing = finish;
                    })
            );
            fixture.detectChanges();
            await settleFreshLink();
            const component = fixture.componentInstance;
            expect(component.selectedPlayer()).toBe(VideoPlayer.VideoJs);
            expect(component.renderedApplications()).toHaveLength(0);
            expect(prepareWebEngine).toHaveBeenCalledWith(
                VideoPlayer.Html5Player
            );
            expect(resolve).toHaveBeenCalledTimes(1);

            finishPreparing();
            await settleFreshLink();
            expect(resolve).toHaveBeenCalledTimes(2);

            if (latestPlayer === VideoPlayer.ArtPlayer) {
                await TestBed.inject(SettingsStore).updateSettings({
                    player: latestPlayer,
                });
                await settleFreshLink();
                expect(resolve).toHaveBeenCalledTimes(2);
            }
            resolveWeb(renewed);
            await settleFreshLink();
            if (latestPlayer === VideoPlayer.ArtPlayer) {
                await settleFreshLink();
                expect(resolve).toHaveBeenCalledTimes(3);
            }
            expect(component.selectedPlayer()).toBe(latestPlayer);
            expect(prepareWebEngine).toHaveBeenLastCalledWith(latestPlayer);
            expect(component.resolvedPlayback()).toEqual(renewed);
            expect(component.renderedApplications()).toHaveLength(1);
        }
    );

    it.each(['return', 'html5'])(
        'renews the web stream before %s',
        async (target) => {
            const renewed = {
                ...expiringPlayback,
                streamUrl: 'https://media.example.test/synthetic-web.m3u8',
            };
            const resolveFresh = vi
                .fn()
                .mockResolvedValueOnce(expiringPlayback)
                .mockResolvedValueOnce(renewed);
            fixture.componentRef.setInput('playback', expiringPlayback);
            fixture.componentRef.setInput('resolveFreshLivePlayback', {
                available: () => true,
                resolve: resolveFresh,
            });
            fixture.detectChanges();
            report(PlaybackDiagnosticCode.MediaDecodeError);
            action('builtIn')!.click();
            fixture.detectChanges();
            await settleFreshLink();
            const [, id] = JSON.parse(postMessage.mock.lastCall?.[0] as string);
            window.dispatchEvent(
                new CustomEvent('iptvnator:android-playback-result', {
                    detail: {
                        id,
                        result: { failed: true, positionMs: 0, durationMs: 0 },
                    },
                })
            );
            fixture.detectChanges();

            const host = fixture.nativeElement as HTMLElement;
            const button =
                target === 'return'
                    ? action('return')
                    : host.querySelector<HTMLButtonElement>(
                          '[data-test-id="playback-recommendation-html5"]'
                      );
            button!.click();
            fixture.detectChanges();
            await settleFreshLink();

            expect(resolveFresh).toHaveBeenCalledTimes(2);
            expect(fixture.componentInstance.resolvedPlayback()).toEqual(
                renewed
            );
            expect(fixture.componentInstance.selectedPlayer()).toBe(
                target === 'html5'
                    ? VideoPlayer.Html5Player
                    : VideoPlayer.VideoJs
            );
            expect(fixture.componentInstance.androidPlayback.suspended()).toBe(
                false
            );
        }
    );

    it.each([
        ['native', classifyNativePlaybackIssue],
        ['VHS', classifyVhsPlaybackIssue],
    ] as const)(
        'offers the external chooser for an unknown HLS failure from %s',
        (_source, classify) => {
            Object.assign(window, { iptvnatorAndroidPlaybackEnabled: false });
            window.dispatchEvent(
                new Event('iptvnator:android-playback-availability')
            );
            const issue = classify(
                { code: 4 },
                createPlaybackSourceMetadata({
                    url: playback.streamUrl,
                    player: 'videojs',
                })
            );
            expect(issue.code).toBe(
                PlaybackDiagnosticCode.UnknownPlaybackError
            );
            reportIssue(issue);
            expect(action('external')).toBeNull();
            replyToExternalCheck(true);

            expect(primary()).toBe(action('retry'));
            expect(action('builtIn')).toBeNull();
            expect(action('external')).not.toBeNull();
            action('external')!.click();
            expect(
                JSON.parse(postMessage.mock.lastCall?.[0] as string)
            ).toEqual([
                'chooseExternalPlayback',
                playback.streamUrl,
                playback.title,
            ]);
        }
    );

    it('ignores a stale external availability reply for a format error', () => {
        report(PlaybackDiagnosticCode.UnsupportedCodec);
        replyToExternalCheck(true, 'synthetic-stale-id');
        expect(action('external')).toBeNull();
        replyToExternalCheck(true);
        expect(action('external')).toBeTruthy();
    });

    it.each([
        ['an oversized title', playback.streamUrl, 256],
        [
            'a URL near the bridge limit',
            `${playback.streamUrl}?token=${'a'.repeat(65_400)}`,
            0,
        ],
    ] as const)(
        'opens the chooser with %s',
        (_case, streamUrl, titleLength) => {
            const title = 'Synthetic title '.repeat(5000);
            fixture.componentRef.setInput('streamUrl', streamUrl);
            fixture.componentRef.setInput('playback', {
                ...playback,
                streamUrl,
                title,
            });
            fixture.detectChanges();
            report(PlaybackDiagnosticCode.UnsupportedCodec);
            replyToExternalCheck(true);

            action('external')?.click();
            expect(
                JSON.parse(postMessage.mock.lastCall?.[0] as string)
            ).toEqual([
                'chooseExternalPlayback',
                streamUrl,
                title.slice(0, titleLength),
            ]);
        }
    );

    it('can switch web engines when Media3 and the external chooser are unavailable', () => {
        Object.assign(window, { iptvnatorAndroidPlaybackEnabled: false });
        window.dispatchEvent(
            new Event('iptvnator:android-playback-availability')
        );
        report(PlaybackDiagnosticCode.MediaDecodeError);
        replyToExternalCheck(false);
        expect(primary()).toBe(action('retry'));
        expect(action('builtIn')).toBeNull();
        expect(action('external')).toBeNull();
        const host: HTMLElement = fixture.nativeElement;
        const engine = host.querySelector<HTMLButtonElement>(
            '[data-test-id="playback-recommendation-html5"]'
        );
        expect(engine).not.toBeNull();
        engine!.click();
        fixture.detectChanges();
        expect(fixture.componentInstance.selectedPlayer()).toBe(
            VideoPlayer.Html5Player
        );
    });

    it.each(['ready', 'cancelled', 'destroyed', 'failed'] as const)(
        'waits for a durable VOD session before opening Media3 (%s)',
        async (outcome) => {
            let finishBegin!: () => void;
            let failBegin!: (error: Error) => void;
            beginActivity.mockReturnValue(
                new Promise<void>((resolve, reject) => {
                    finishBegin = resolve;
                    failBegin = reject;
                })
            );
            fixture.componentRef.setInput('playback', {
                ...playback,
                isLive: false,
                contentInfo: {
                    playlistId: 'synthetic-source',
                    contentType: 'vod',
                    contentXtreamId: 17,
                    activitySessionId: 'synthetic-activity',
                },
            });
            fixture.detectChanges();
            expect(beginActivity).toHaveBeenCalledTimes(1);

            const component = fixture.componentInstance;
            component.androidPlayback.open(
                component.resolvedPlayback(),
                component.resolvedIsLive(),
                component.effectiveStartTime(),
                component.showCaptions(),
                component.fullscreenSurface
            );
            fixture.detectChanges();
            expect(
                postMessage.mock.calls.some(
                    ([message]) => JSON.parse(message)[0] === 'playNative'
                )
            ).toBe(false);

            const native = fixture.componentInstance.androidPlayback;
            if (outcome === 'cancelled') {
                const actions = (
                    fixture.nativeElement as HTMLElement
                ).querySelector('.web-player-android-actions');
                const returnToWeb = actions?.querySelector<HTMLButtonElement>(
                    'button:not([data-tv-native-playback])'
                );
                expect(returnToWeb).toBeTruthy();
                returnToWeb?.click();
            }
            if (outcome === 'destroyed') fixture.destroy();
            if (outcome === 'failed') failBegin(new Error('Synthetic failure'));
            else finishBegin();
            await fixture.whenStable();

            const playRequests = postMessage.mock.calls
                .map(([message]) => JSON.parse(message))
                .filter(([command]) => command === 'playNative');
            if (outcome === 'ready') {
                expect(playRequests).toHaveLength(1);
                expect(playRequests[0][2]).toMatchObject({
                    checkpoint: { activitySessionId: 'synthetic-activity' },
                });
            } else {
                expect(playRequests).toEqual([]);
                expect(native.suspended()).toBe(false);
            }
        }
    );

    it.each([false, true])(
        'allows the guide to retune after live Media3 exit, EOF=%s',
        (ended) => {
            const component = fixture.componentInstance;
            const started = vi.fn();
            component.playbackStarted.subscribe(started);
            const binding = component.activeBinding();
            if (!binding) throw new Error('Expected an active web player');
            component.handlePlaybackIssue(
                {
                    code: PlaybackDiagnosticCode.UnsupportedCodec,
                    source: PlaybackDiagnosticSource.Hls,
                    sourceUrl: playback.streamUrl,
                    player: 'videojs',
                    container: 'hls',
                    audioCodecs: ['ac-3'],
                    videoCodecs: ['avc1.640028'],
                },
                binding
            );

            fixture.detectChanges();
            fixture.nativeElement
                .querySelector('[data-tv-native-playback]')
                .click();
            fixture.detectChanges();
            const [, id] = JSON.parse(postMessage.mock.lastCall?.[0] as string);
            expect(component.androidPlayback.suspended()).toBe(true);
            window.dispatchEvent(
                new CustomEvent('iptvnator:android-playback-result', {
                    detail: {
                        id,
                        result: {
                            positionMs: 0,
                            durationMs: 0,
                            playedMs: 2000,
                            started: true,
                            ended,
                        },
                    },
                })
            );

            expect(started).not.toHaveBeenCalled();
            expect(component.hasStartedPlayback()).toBe(false);
            expect(component.retryFailedPlayback()).toBe(true);
            expect(component.androidPlayback.suspended()).toBe(false);
        }
    );
});
