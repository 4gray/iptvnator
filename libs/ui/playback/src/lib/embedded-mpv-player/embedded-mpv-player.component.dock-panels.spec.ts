import type { MockInstance } from 'vitest';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import {
    EmbeddedMpvSession,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { HIDDEN_BOUNDS } from './embedded-mpv-format.utils';
import { EmbeddedMpvOverlayVisibilityService } from './embedded-mpv-overlay-visibility.service';
import { EmbeddedMpvPlayerComponent } from './embedded-mpv-player.component';
import {
    EmbeddedMpvBoundsProvider,
    EmbeddedMpvSessionController,
} from './embedded-mpv-session-controller';

@Component({
    imports: [EmbeddedMpvPlayerComponent],
    template: `<app-embedded-mpv-player
        [playback]="playback"
        [fullscreenTarget]="stage()"
    />`,
})
class DockPanelsHostComponent {
    readonly stage = signal<HTMLElement | null>(null);
    playback: ResolvedPortalPlayback = {
        streamUrl: 'https://example.test/movie/42.mp4',
        title: 'Movie',
        contentInfo: {
            playlistId: 'playlist-1',
            contentXtreamId: 42,
            contentType: 'vod',
        },
    };
}

const HOST_RECT = { left: 4, top: 8, width: 1280, height: 720 };
const FULL_BOUNDS = { x: 4, y: 8, width: 1280, height: 720 };
const HOST_STUB = {
    getBoundingClientRect: () => HOST_RECT,
} as unknown as HTMLElement;

describe('EmbeddedMpvPlayerComponent dock panels', () => {
    let fixture: ComponentFixture<DockPanelsHostComponent>;
    let player: EmbeddedMpvPlayerComponent;
    let controller: EmbeddedMpvSessionController;
    let boundsProviderSpy: MockInstance;
    const overlayActive = signal(false);

    const boundsProvider = (): EmbeddedMpvBoundsProvider =>
        boundsProviderSpy.mock.calls[0][0];

    const query = (selector: string) =>
        fixture.debugElement.query(By.css(selector));
    const queryAll = (selector: string) =>
        fixture.debugElement.queryAll(By.css(selector));

    const configureReadyController = () => {
        controller.support.set({
            supported: true,
            platform: 'darwin',
            engine: 'native',
            capabilities: {
                subtitles: true,
                playbackSpeed: true,
                aspectOverride: true,
                screenshot: false,
                recording: false,
            },
        });
        controller.sessionId.set('session-1');
        controller.session.set({
            id: 'session-1',
            title: 'Movie',
            streamUrl: 'https://example.test/movie/42.mp4',
            status: 'playing',
            positionSeconds: 30,
            durationSeconds: 120,
            volume: 1,
            audioTracks: [
                {
                    id: 1,
                    language: 'eng',
                    selected: true,
                    defaultTrack: true,
                },
                { id: 2, language: 'deu', selected: false },
            ],
            selectedAudioTrackId: 1,
            subtitleTracks: [
                { id: 21, language: 'eng', selected: false },
                { id: 22, language: 'deu', selected: false },
            ],
            selectedSubtitleTrackId: null,
            playbackSpeed: 1,
            aspectOverride: 'no',
            recording: { active: false },
            startedAt: '2026-07-19T12:00:00Z',
            updatedAt: '2026-07-19T12:00:00Z',
        } satisfies EmbeddedMpvSession);
        fixture.detectChanges();
    };

    beforeEach(async () => {
        overlayActive.set(false);
        boundsProviderSpy = vi.spyOn(
            EmbeddedMpvSessionController.prototype,
            'setBoundsProvider'
        );

        await TestBed.configureTestingModule({
            imports: [DockPanelsHostComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: EmbeddedMpvOverlayVisibilityService,
                    useValue: { overlayActive },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(DockPanelsHostComponent);
        fixture.detectChanges();
        const playerDebugElement = fixture.debugElement.query(
            By.directive(EmbeddedMpvPlayerComponent)
        );
        player = playerDebugElement.componentInstance;
        controller = playerDebugElement.injector.get(
            EmbeddedMpvSessionController
        );
        configureReadyController();
    });

    afterEach(() => {
        fixture.destroy();
        boundsProviderSpy.mockRestore();
        localStorage.removeItem('playerVideoFit');
    });

    it('forwards image settings from the shared frame-copy panel', () => {
        const setVideoFit = vi
            .spyOn(controller, 'setVideoFit')
            .mockResolvedValue(undefined);
        controller.support.update((support) =>
            support?.capabilities
                ? {
                      ...support,
                      engine: 'frame-copy',
                      capabilities: { ...support.capabilities, videoFit: true },
                  }
                : support
        );
        fixture.detectChanges();
        query(
            '[data-test-id="player-controls-settings-button"]'
        ).nativeElement.click();
        fixture.detectChanges();
        query('[data-video-fit="crop"]').nativeElement.click();
        fixture.detectChanges();
        expect(setVideoFit).toHaveBeenCalledWith('crop');
        expect(
            query('[data-video-fit="crop"]').nativeElement.getAttribute(
                'aria-checked'
            )
        ).toBe('true');
        expect(query('app-player-settings-panel')).not.toBeNull();
    });

    it('forwards fit through the session controller to the canonical native session', async () => {
        const previous = Object.getOwnPropertyDescriptor(window, 'electron');
        const setEmbeddedMpvVideoFit = vi
            .fn()
            .mockResolvedValue(controller.session());
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { setEmbeddedMpvVideoFit },
        });
        try {
            await controller.setVideoFit('stretch');
            expect(setEmbeddedMpvVideoFit).toHaveBeenCalledWith(
                'session-1',
                'stretch'
            );
        } finally {
            if (previous) Object.defineProperty(window, 'electron', previous);
            else Reflect.deleteProperty(window, 'electron');
        }
    });

    it('does not reset configured native fit when controls first mount', () => {
        const setVideoFit = vi
            .spyOn(controller, 'setVideoFit')
            .mockResolvedValue(undefined);
        controller.support.update((support) =>
            support?.capabilities
                ? {
                      ...support,
                      capabilities: { ...support.capabilities, videoFit: true },
                  }
                : support
        );
        fixture.detectChanges();
        expect(player.videoFitMode()).toBe('original');
        expect(setVideoFit).not.toHaveBeenCalled();
        player.selectVideoFit('crop');
        fixture.detectChanges();
        expect(setVideoFit).toHaveBeenCalledWith('crop');
        controller.sessionId.set('session-2');
        fixture.detectChanges();
        expect(setVideoFit.mock.calls).toEqual([['crop'], ['crop']]);
        player.selectVideoFit('original');
        fixture.detectChanges();
        expect(setVideoFit).toHaveBeenLastCalledWith('original');
        controller.sessionId.set('session-3');
        fixture.detectChanges();
        expect(setVideoFit).toHaveBeenCalledTimes(3);
        expect(localStorage.getItem('playerVideoFit')).toBeNull();
    });

    it('keeps full host bounds while every control menu is open', () => {
        const provider = boundsProvider();

        expect(provider(HOST_STUB)).toEqual(FULL_BOUNDS);

        for (const menu of [
            'volume',
            'audio',
            'subtitle',
            'speed',
            'aspect',
        ] as const) {
            player.menus.open(menu);
            // Core regression: menus render inside the fixed dock strip, so
            // the native MPV view must never shrink (no bottom cutout).
            expect(provider(HOST_STUB)).toEqual(FULL_BOUNDS);
        }
    });

    it('fills the player and uncovers the dock only while controls show', () => {
        const overlayClass = '.embedded-mpv-player--controls-overlay';
        configureReadyController();
        // An addon without the capability keeps the reserved strip.
        expect(query(overlayClass)).toBeNull();
        expect(boundsProvider()(HOST_STUB)).toEqual(FULL_BOUNDS);

        controller.support.update(
            (support) =>
                support && {
                    ...support,
                    capabilities: {
                        ...player.capabilities(),
                        controlsOverlay: true,
                    },
                }
        );
        fixture.detectChanges();
        expect(query(overlayClass)).not.toBeNull();

        const controls = query('.embedded-mpv-player__controls').nativeElement;
        controls.getBoundingClientRect = () => ({ height: 64 }) as DOMRect;
        const host = {
            ...HOST_STUB,
            parentElement: controls.parentElement,
        } as unknown as HTMLElement;
        const sync = vi.spyOn(controller, 'triggerBoundsSync');

        player.controlsVisible.set(true);
        fixture.detectChanges();
        expect(boundsProvider()(host)).toEqual({
            ...FULL_BOUNDS,
            controlsInset: 64,
        });

        sync.mockClear();
        player.controlsVisible.set(false);
        fixture.detectChanges();
        expect(sync).toHaveBeenCalled();
        expect(boundsProvider()(host)).toEqual({
            ...FULL_BOUNDS,
            controlsInset: 0,
        });
    });

    it('uncovers the HTTP error and Retry, then restores the native view', () => {
        const sync = vi.spyOn(controller, 'triggerBoundsSync');
        controller.session.update(
            (session) =>
                session && { ...session, status: 'error', error: 'HTTP 404' }
        );
        fixture.detectChanges();
        expect(sync).toHaveBeenCalled();
        expect(boundsProvider()(HOST_STUB)).toEqual(HIDDEN_BOUNDS);
        expect(query('[role="alert"]').nativeElement.textContent).toContain(
            'HTTP 404'
        );

        sync.mockClear();
        query('.embedded-mpv-player__retry').nativeElement.click();
        fixture.detectChanges();
        expect(sync).toHaveBeenCalled();
        expect(query('[role="alert"]')).toBeNull();
        expect(boundsProvider()(HOST_STUB)).toEqual(FULL_BOUNDS);
    });

    it('keeps the frame-copy canvas at full size behind the recovery overlay', () => {
        controller.support.update(
            (support) => support && { ...support, engine: 'frame-copy' }
        );
        controller.session.update(
            (session) =>
                session && { ...session, status: 'error', error: 'HTTP 404' }
        );
        fixture.detectChanges();
        expect(query('.embedded-mpv-player__retry')).not.toBeNull();
        expect(boundsProvider()(HOST_STUB)).toEqual(FULL_BOUNDS);
    });

    it('still hides the native view while a modal overlay is active', () => {
        overlayActive.set(true);
        expect(boundsProvider()(HOST_STUB)).toEqual(HIDDEN_BOUNDS);

        overlayActive.set(false);
        expect(boundsProvider()(HOST_STUB)).toEqual(FULL_BOUNDS);
    });

    it('morphs the dock row into a horizontal audio panel with menu roles', () => {
        query('[data-embedded-mpv-menu-button="audio"]').nativeElement.click();
        fixture.detectChanges();

        expect(query('.embedded-mpv-player__transport')).toBeNull();
        expect(query('app-embedded-mpv-dock-panel')).not.toBeNull();

        const ribbon = query('.embedded-mpv-dock-panel__ribbon');
        expect(ribbon.attributes['role']).toBe('menu');
        expect(ribbon.attributes['aria-orientation']).toBe('horizontal');

        const chips = queryAll('.embedded-mpv-dock-panel__chip');
        expect(chips).toHaveLength(2);
        expect(chips[0].attributes['role']).toBe('menuitemradio');
        expect(chips[0].nativeElement.getAttribute('aria-checked')).toBe(
            'true'
        );
        expect(chips[0].nativeElement.tabIndex).toBe(0);
        expect(chips[1].nativeElement.getAttribute('aria-checked')).toBe(
            'false'
        );
        expect(chips[1].nativeElement.tabIndex).toBe(-1);
        expect(chips[1].nativeElement.getAttribute('title')).toContain('deu');
    });

    it('selects an audio chip, closes the panel, and restores the row', async () => {
        const setAudioTrack = vi
            .spyOn(controller, 'setAudioTrack')
            .mockResolvedValue(undefined);

        query('[data-embedded-mpv-menu-button="audio"]').nativeElement.click();
        fixture.detectChanges();
        queryAll('.embedded-mpv-dock-panel__chip')[1].nativeElement.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(setAudioTrack).toHaveBeenCalledWith(2);
        expect(player.menus.audioOpen()).toBe(false);
        expect(query('app-embedded-mpv-dock-panel')).toBeNull();
        expect(query('.embedded-mpv-player__transport')).not.toBeNull();
    });

    it('renders the subtitles-off chip first and maps it to track -1', async () => {
        const setSubtitleTrack = vi
            .spyOn(controller, 'setSubtitleTrack')
            .mockResolvedValue(undefined);

        query(
            '[data-embedded-mpv-menu-button="subtitle"]'
        ).nativeElement.click();
        fixture.detectChanges();

        const chips = queryAll('.embedded-mpv-dock-panel__chip');
        expect(chips).toHaveLength(3);
        expect(chips[0].nativeElement.getAttribute('aria-checked')).toBe(
            'true'
        );

        chips[0].nativeElement.click();
        await fixture.whenStable();
        expect(setSubtitleTrack).toHaveBeenCalledWith(-1);

        query(
            '[data-embedded-mpv-menu-button="subtitle"]'
        ).nativeElement.click();
        fixture.detectChanges();
        queryAll('.embedded-mpv-dock-panel__chip')[2].nativeElement.click();
        await fixture.whenStable();
        expect(setSubtitleTrack).toHaveBeenCalledWith(22);
    });

    describe('external subtitles and timing', () => {
        const subtitleButton = () =>
            query('[data-embedded-mpv-menu-button="subtitle"]');
        const subtitleChip = (id: string) =>
            query(`[data-embedded-mpv-chip="${id}"]`);

        const configureSubtitles = (
            capabilities: {
                externalSubtitles?: boolean;
                subtitleDelay?: boolean;
                subtitleStyle?: boolean;
            },
            subtitleTracks: EmbeddedMpvSession['subtitleTracks']
        ) => {
            controller.support.update((support) =>
                support?.capabilities
                    ? {
                          ...support,
                          capabilities: {
                              ...support.capabilities,
                              ...capabilities,
                          },
                      }
                    : support
            );
            controller.session.update((session) =>
                session ? { ...session, subtitleTracks } : session
            );
            fixture.detectChanges();
        };

        it('offers the button without tracks when files can be loaded', () => {
            configureSubtitles(
                { externalSubtitles: true, subtitleDelay: true },
                []
            );
            subtitleButton().nativeElement.click();
            fixture.detectChanges();

            expect(subtitleChip('off')).not.toBeNull();
            expect(subtitleChip('load').attributes['role']).toBe('menuitem');
            // Nothing to shift until there is a track.
            expect(subtitleChip('delay-increase')).toBeNull();
        });

        it('hides the button without tracks when files cannot be loaded', () => {
            configureSubtitles({}, []);
            expect(subtitleButton()).toBeNull();
        });

        it('adds no file or timing chips on an engine without them', () => {
            subtitleButton().nativeElement.click();
            fixture.detectChanges();
            expect(subtitleChip('load')).toBeNull();
            expect(subtitleChip('delay-increase')).toBeNull();
        });

        it('loads a file and keeps the panel open to show the new track', async () => {
            const addExternalSubtitle = vi
                .spyOn(controller, 'addExternalSubtitle')
                .mockResolvedValue(true);
            configureSubtitles({ externalSubtitles: true }, []);
            subtitleButton().nativeElement.click();
            fixture.detectChanges();
            subtitleChip('load').nativeElement.click();
            await fixture.whenStable();

            expect(addExternalSubtitle).toHaveBeenCalledTimes(1);
            expect(player.menus.subtitleOpen()).toBe(true);
        });

        it('shifts the timing in steps and resets it without closing', () => {
            const setSubtitleDelay = vi
                .spyOn(controller, 'setSubtitleDelay')
                .mockResolvedValue(undefined);
            configureSubtitles({ subtitleDelay: true }, [
                { id: 21, language: 'spa', selected: true },
            ]);
            subtitleButton().nativeElement.click();
            fixture.detectChanges();
            const press = (id: string) => {
                subtitleChip(id).nativeElement.click();
                fixture.detectChanges();
            };

            press('delay-increase');
            press('delay-increase');
            expect(setSubtitleDelay).toHaveBeenLastCalledWith(1);
            expect(
                subtitleChip('delay-reset').nativeElement.textContent
            ).toContain('+1.0 s');

            press('delay-reset');
            expect(setSubtitleDelay).toHaveBeenLastCalledWith(0);
            press('delay-decrease');
            expect(setSubtitleDelay).toHaveBeenLastCalledWith(-0.5);
            expect(player.menus.subtitleOpen()).toBe(true);
        });

        it('changes size, position and color in their own panel', () => {
            localStorage.removeItem('subtitleStyle');
            const setSubtitleStyle = vi
                .spyOn(controller, 'setSubtitleStyle')
                .mockResolvedValue(undefined);
            configureSubtitles({ subtitleStyle: true }, [
                { id: 21, language: 'spa', selected: true },
            ]);
            subtitleButton().nativeElement.click();
            fixture.detectChanges();
            const press = (id: string) => {
                subtitleChip(id).nativeElement.click();
                fixture.detectChanges();
            };
            press('style');
            expect(subtitleChip('21')).toBeNull();

            press('size-increase');
            press('position-up');
            press('position-up');
            press('position-down');
            press('color');
            expect(setSubtitleStyle).toHaveBeenLastCalledWith({
                sizePercent: 125,
                color: '#ffffff',
                raisePercent: 5,
            });
            press('size-decrease');
            press('size-decrease');
            press('size-decrease');
            press('position-reset');
            expect(setSubtitleStyle).toHaveBeenLastCalledWith({
                sizePercent: 75,
                color: '#ffffff',
            });
            press('size-reset');
            expect(
                subtitleChip('size-reset').nativeElement.textContent
            ).toContain('100%');

            query(
                '[data-test-id="embedded-mpv-dock-panel-back"]'
            ).nativeElement.click();
            fixture.detectChanges();
            expect(subtitleChip('21')).not.toBeNull();
            localStorage.removeItem('subtitleStyle');
        });

        it('offers no appearance panel without the capability or a track', () => {
            const track = { id: 21, language: 'spa', selected: true };
            configureSubtitles({}, [track]);
            subtitleButton().nativeElement.click();
            fixture.detectChanges();
            expect(subtitleChip('style')).toBeNull();

            configureSubtitles(
                { subtitleStyle: true, externalSubtitles: true },
                []
            );
            expect(subtitleChip('style')).toBeNull();
        });

        it('keeps subtitles reachable under More on a narrow player', () => {
            configureSubtitles({ externalSubtitles: true }, []);
            player.dockLayout.width.set(340);
            fixture.detectChanges();
            query(
                '[data-embedded-mpv-menu-button="more"]'
            ).nativeElement.click();
            fixture.detectChanges();
            subtitleChip('subtitle').nativeElement.click();
            fixture.detectChanges();
            expect(subtitleChip('load')).not.toBeNull();
        });
    });

    it('selects speed and aspect presets from horizontal chip rows', async () => {
        const setSpeed = vi
            .spyOn(controller, 'setSpeed')
            .mockResolvedValue(undefined);
        const setAspect = vi
            .spyOn(controller, 'setAspect')
            .mockResolvedValue(undefined);

        query('[data-embedded-mpv-menu-button="speed"]').nativeElement.click();
        fixture.detectChanges();
        expect(queryAll('.embedded-mpv-dock-panel__chip')).toHaveLength(6);
        queryAll('.embedded-mpv-dock-panel__chip')[4].nativeElement.click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(setSpeed).toHaveBeenCalledWith(1.5);

        query('[data-embedded-mpv-menu-button="aspect"]').nativeElement.click();
        fixture.detectChanges();
        expect(queryAll('.embedded-mpv-dock-panel__chip')).toHaveLength(5);
        queryAll('.embedded-mpv-dock-panel__chip')[1].nativeElement.click();
        await fixture.whenStable();
        expect(setAspect).toHaveBeenCalledWith('16:9');
    });

    it('picks video fit from in-dock chips without a CDK overlay', async () => {
        const setVideoFit = vi
            .spyOn(controller, 'setVideoFit')
            .mockResolvedValue(undefined);
        controller.support.set({
            supported: true,
            platform: 'darwin',
            engine: 'native',
            capabilities: {
                subtitles: true,
                playbackSpeed: true,
                aspectOverride: true,
                videoFit: true,
                screenshot: false,
                recording: false,
            },
        });
        fixture.detectChanges();
        await fixture.whenStable();
        setVideoFit.mockClear();

        query('[data-embedded-mpv-menu-button="fit"]').nativeElement.click();
        fixture.detectChanges();

        expect(document.querySelector('.cdk-overlay-backdrop')).toBeNull();
        expect(boundsProvider()(HOST_STUB)).toEqual(FULL_BOUNDS);
        const chips = queryAll('.embedded-mpv-dock-panel__chip');
        expect(chips).toHaveLength(3);
        expect(chips[0].nativeElement.getAttribute('aria-checked')).toBe(
            'true'
        );

        chips[1].nativeElement.click();
        fixture.detectChanges();
        await fixture.whenStable();

        expect(setVideoFit).toHaveBeenCalledWith('crop');
        expect(player.videoFitMode()).toBe('crop');
        expect(player.menus.fitOpen()).toBe(false);
        expect(query('.embedded-mpv-player__transport')).not.toBeNull();
    });

    it('keeps a multiview companion fit separate from the shared fullscreen stage', () => {
        const stage = document.createElement('div');
        fixture.componentInstance.stage.set(stage);
        fixture.detectChanges();
        player.selectVideoFit('stretch');
        const companion = TestBed.createComponent(EmbeddedMpvPlayerComponent);
        companion.componentRef.setInput(
            'playback',
            fixture.componentInstance.playback
        );
        companion.componentRef.setInput('fullscreenTarget', stage);
        companion.componentRef.setInput('multiviewSlot', 2);
        companion.detectChanges();

        expect(companion.componentInstance.videoFitMode()).toBe('original');
        companion.componentInstance.selectVideoFit('crop');
        fixture.detectChanges();
        companion.detectChanges();
        expect(player.videoFitMode()).toBe('stretch');
        expect(companion.componentInstance.videoFitMode()).toBe('crop');
        expect(localStorage.getItem('playerVideoFit')).toBe('stretch');
        player.selectVideoFit('original');
        fixture.detectChanges();
        companion.detectChanges();
        expect(companion.componentInstance.videoFitMode()).toBe('crop');
        expect(localStorage.getItem('playerVideoFit')).toBeNull();
        companion.destroy();

        const reopened = TestBed.createComponent(EmbeddedMpvPlayerComponent);
        reopened.componentRef.setInput(
            'playback',
            fixture.componentInstance.playback
        );
        reopened.componentRef.setInput('fullscreenTarget', stage);
        reopened.componentRef.setInput('multiviewSlot', 2);
        reopened.detectChanges();
        expect(reopened.componentInstance.videoFitMode()).toBe('original');
        reopened.destroy();
    });

    it('restores Linux fit only after each playback process becomes ready', () => {
        const setVideoFit = vi
            .spyOn(controller, 'setVideoFit')
            .mockResolvedValue(undefined);
        controller.support.update((support) =>
            support && support.capabilities
                ? {
                      ...support,
                      platform: 'linux',
                      capabilities: { ...support.capabilities, videoFit: true },
                  }
                : support
        );
        const snapshot = controller.session();
        if (!snapshot) throw new Error('Expected ready session');
        controller.session.set({ ...snapshot, status: 'loading' });
        player.selectVideoFit('stretch');
        fixture.detectChanges();
        expect(setVideoFit).not.toHaveBeenCalled();

        controller.session.set({ ...snapshot, status: 'playing' });
        fixture.detectChanges();
        expect(setVideoFit).toHaveBeenCalledTimes(1);
        expect(setVideoFit).toHaveBeenLastCalledWith('stretch');
        controller.session.set({ ...snapshot, positionSeconds: 31 });
        fixture.detectChanges();
        expect(setVideoFit).toHaveBeenCalledTimes(1);

        controller.session.set({ ...snapshot, status: 'loading' });
        fixture.detectChanges();
        controller.session.set({ ...snapshot, status: 'playing' });
        fixture.detectChanges();
        expect(setVideoFit).toHaveBeenCalledTimes(2);
        expect(setVideoFit).toHaveBeenLastCalledWith('stretch');
    });

    it('expands volume inline without morphing the row', () => {
        player.menus.open('volume');
        fixture.detectChanges();

        expect(query('.embedded-mpv-player__volume-inline')).not.toBeNull();
        expect(query('.embedded-mpv-player__transport')).not.toBeNull();
        expect(query('app-embedded-mpv-dock-panel')).toBeNull();

        const slider = query('.embedded-mpv-player__slider--volume')
            .nativeElement as HTMLInputElement;
        slider.value = '0.4';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        fixture.detectChanges();

        expect(player.volume()).toBe(0.4);
    });

    it('closes an open panel with Escape', () => {
        query('[data-embedded-mpv-menu-button="speed"]').nativeElement.click();
        fixture.detectChanges();
        expect(player.menus.speedOpen()).toBe(true);

        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
        fixture.detectChanges();

        expect(player.menus.anyOpen()).toBe(false);
        expect(query('.embedded-mpv-player__transport')).not.toBeNull();
    });

    it('blocks seek and volume arrow shortcuts while a chip panel is open', () => {
        const seekBy = vi.spyOn(controller, 'seekBy').mockResolvedValue(true);
        const volumeBefore = player.volume();

        query('[data-embedded-mpv-menu-button="audio"]').nativeElement.click();
        fixture.detectChanges();

        for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
            document.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                })
            );
        }

        expect(seekBy).not.toHaveBeenCalled();
        expect(player.volume()).toBe(volumeBefore);

        player.menus.closeAll();
        fixture.detectChanges();
        document.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'ArrowRight',
                bubbles: true,
                cancelable: true,
            })
        );
        expect(seekBy).toHaveBeenCalledWith(5);
    });

    it('folds rarely used actions into More on a narrow player', async () => {
        const setSpeed = vi
            .spyOn(controller, 'setSpeed')
            .mockResolvedValue(undefined);
        player.dockLayout.width.set(560);
        fixture.detectChanges();

        const root = query('.embedded-mpv-player');
        expect(root.classes['embedded-mpv-player--dock-compact']).toBe(true);
        expect(query('[data-embedded-mpv-menu-button="speed"]')).toBeNull();
        expect(query('[data-embedded-mpv-menu-button="aspect"]')).toBeNull();
        expect(query('[data-embedded-mpv-menu-button="audio"]')).not.toBeNull();
        expect(
            query('[data-embedded-mpv-menu-button="subtitle"]')
        ).not.toBeNull();

        query('[data-embedded-mpv-menu-button="more"]').nativeElement.click();
        fixture.detectChanges();

        const chips = queryAll('.embedded-mpv-dock-panel__chip');
        expect(chips.map((chip) => chip.attributes['role'])).toEqual([
            'menuitem',
            'menuitem',
        ]);
        expect(chips[0].nativeElement.getAttribute('aria-checked')).toBeNull();
        expect(chips[0].nativeElement.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.PLAYBACK_SPEED'
        );
        expect(chips[1].nativeElement.textContent).toContain(
            'EMBEDDED_MPV.PLAYER.ASPECT_RATIO'
        );

        chips[0].nativeElement.click();
        fixture.detectChanges();
        expect(player.menus.speedOpen()).toBe(true);
        expect(player.menus.moreOpen()).toBe(false);
        queryAll('.embedded-mpv-dock-panel__chip')[4].nativeElement.click();
        await fixture.whenStable();
        expect(setSpeed).toHaveBeenCalledWith(1.5);
    });

    it('keeps only play, time, volume, More and fullscreen when narrow', () => {
        player.dockLayout.width.set(340);
        fixture.detectChanges();

        expect(
            query('.embedded-mpv-player').classes[
                'embedded-mpv-player--dock-compact'
            ]
        ).toBe(true);
        for (const kind of ['audio', 'subtitle', 'speed', 'aspect']) {
            expect(
                query(`[data-embedded-mpv-menu-button="${kind}"]`)
            ).toBeNull();
        }
        // The keyboard arrows still seek; the ±10 buttons leave the row.
        const transportButtons = queryAll(
            '.embedded-mpv-player__transport button'
        );
        expect(transportButtons).toHaveLength(1);
        expect(query('.embedded-mpv-player__slider')).not.toBeNull();
        expect(query('[data-embedded-mpv-menu-button="more"]')).not.toBeNull();
    });

    it('shows no More button while every action fits', () => {
        player.dockLayout.width.set(1200);
        fixture.detectChanges();
        expect(query('[data-embedded-mpv-menu-button="more"]')).toBeNull();
        expect(query('[data-embedded-mpv-menu-button="speed"]')).not.toBeNull();
    });

    it('closes More once a wider player has nothing folded', async () => {
        document.body.appendChild(fixture.nativeElement);
        player.dockLayout.width.set(560);
        fixture.detectChanges();
        query('[data-embedded-mpv-menu-button="more"]').nativeElement.click();
        fixture.detectChanges();
        expect(player.menus.moreOpen()).toBe(true);

        player.dockLayout.width.set(1200);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(player.menus.anyOpen()).toBe(false);
        // The More button is gone too, so focus lands on play instead.
        expect(document.activeElement).toBe(
            query('.embedded-mpv-player__transport button').nativeElement
        );
    });

    it('returns focus to More after a folded panel closes', async () => {
        document.body.appendChild(fixture.nativeElement);
        player.dockLayout.width.set(560);
        fixture.detectChanges();
        query('[data-embedded-mpv-menu-button="more"]').nativeElement.click();
        fixture.detectChanges();
        queryAll('.embedded-mpv-dock-panel__chip')[0].nativeElement.click();
        fixture.detectChanges();
        await fixture.whenStable();

        query(
            '[data-test-id="embedded-mpv-dock-panel-back"]'
        ).nativeElement.click();
        fixture.detectChanges();
        await fixture.whenStable();

        expect(document.activeElement).toBe(
            query('[data-embedded-mpv-menu-button="more"]').nativeElement
        );
    });
});
