import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import type {
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerController,
} from './player-controls.model';

function createFakeController() {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
    });
    const state: WritableSignal<PlayerControlsState> = signal(
        createEmptyControlsState()
    );
    const commands: jest.Mocked<PlayerControlsCommands> = {
        togglePlay: jest.fn(),
        seekTo: jest.fn(),
        seekBy: jest.fn(),
        setVolume: jest.fn(),
        setAudioTrack: jest.fn(),
        setSubtitleTrack: jest.fn(),
        addExternalSubtitleFile: jest.fn(),
        setSubtitleDelay: jest.fn(),
        setSubtitleStyle: jest.fn(),
        setQualityLevel: jest.fn(),
        setPlaybackSpeed: jest.fn(),
        setVideoFit: jest.fn(),
        setAspectRatio: jest.fn(),
        toggleRecording: jest.fn(),
        togglePictureInPicture: jest.fn(),
        jumpToLiveEdge: jest.fn(),
        setPictureAdjustments: jest.fn(),
    };
    const controller: PlayerController = { capabilities, state, commands };
    return { controller, capabilities, state, commands };
}

describe('PlayerControlsComponent surface, fullscreen and shortcuts', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    let component: PlayerControlsComponent;
    let fake: ReturnType<typeof createFakeController>;
    let surface: HTMLElement;
    let fullscreenElement: Element | null;
    let requestFullscreen: jest.Mock;
    let exitFullscreen: jest.Mock;

    const setCapabilities = (overrides: Partial<PlayerControlsCapabilities>) =>
        fake.capabilities.set({ ...DEFAULT_PLAYER_CAPABILITIES, ...overrides });

    const setState = (overrides: Partial<PlayerControlsState>) =>
        fake.state.set({ ...createEmptyControlsState(), ...overrides });

    const pressKey = (key: string) => {
        const event = new KeyboardEvent('keydown', {
            key,
            cancelable: true,
        });
        document.dispatchEvent(event);
        return event.defaultPrevented;
    };

    beforeEach(async () => {
        localStorage.removeItem('volume');
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();

        surface = document.createElement('div');
        document.body.appendChild(surface);

        fullscreenElement = null;
        requestFullscreen = jest.fn(async () => {
            fullscreenElement = surface;
            document.dispatchEvent(new Event('fullscreenchange'));
        });
        exitFullscreen = jest.fn(async () => {
            fullscreenElement = null;
            document.dispatchEvent(new Event('fullscreenchange'));
        });
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: () => fullscreenElement,
        });
        (surface as HTMLElement & { requestFullscreen: jest.Mock })[
            'requestFullscreen'
        ] = requestFullscreen;
        (document as Document & { exitFullscreen: jest.Mock })[
            'exitFullscreen'
        ] = exitFullscreen;

        fake = createFakeController();
        fixture = TestBed.createComponent(PlayerControlsComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('controller', fake.controller);
        fixture.componentRef.setInput('playerSurface', surface);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        surface.remove();
        jest.useRealTimers();
    });

    describe('surface interactions', () => {
        it('reveals hidden controls on pointer movement over the surface', () => {
            jest.useFakeTimers();
            setState({ status: 'playing' });
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            expect(component.controlsAreVisible()).toBe(false);

            surface.dispatchEvent(new MouseEvent('pointermove'));
            expect(component.controlsAreVisible()).toBe(true);
        });

        it('toggles play after a short delay on a plain viewport click', () => {
            jest.useFakeTimers();
            surface.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();

            jest.advanceTimersByTime(250);
            expect(fake.commands.togglePlay).toHaveBeenCalledTimes(1);
        });

        it('does not toggle playback from the surface while loading', () => {
            jest.useFakeTimers();
            setState({ status: 'loading' });
            fixture.detectChanges();

            surface.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            setState({ status: 'playing' });
            fixture.detectChanges();
            jest.advanceTimersByTime(250);

            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
        });

        it('does not toggle playback if loading starts during the click delay', () => {
            jest.useFakeTimers();
            setState({ status: 'playing' });
            fixture.detectChanges();

            surface.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            setState({ status: 'loading' });
            fixture.detectChanges();
            jest.advanceTimersByTime(250);

            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
        });

        it('detaches surface interactions while controls are disabled', () => {
            jest.useFakeTimers();
            setCapabilities({ fullscreen: true });
            const reveal = jest.spyOn(component, 'reveal');
            fixture.componentRef.setInput('showControls', false);
            fixture.detectChanges();

            surface.dispatchEvent(new MouseEvent('pointermove'));
            surface.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            surface.dispatchEvent(
                new MouseEvent('dblclick', { bubbles: true })
            );
            jest.advanceTimersByTime(1000);

            expect(reveal).not.toHaveBeenCalled();
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
            expect(requestFullscreen).not.toHaveBeenCalled();
        });

        it('a double-click cancels the pending pause and toggles fullscreen', () => {
            jest.useFakeTimers();
            setCapabilities({ fullscreen: true });
            fixture.detectChanges();

            surface.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            surface.dispatchEvent(
                new MouseEvent('dblclick', { bubbles: true })
            );
            jest.advanceTimersByTime(1000);

            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
            expect(requestFullscreen).toHaveBeenCalledTimes(1);
        });

        it('ignores clicks and double-clicks on interactive elements', () => {
            jest.useFakeTimers();
            setCapabilities({ fullscreen: true });
            fixture.detectChanges();
            const button = document.createElement('button');
            surface.appendChild(button);

            button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
            jest.advanceTimersByTime(1000);

            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
            expect(requestFullscreen).not.toHaveBeenCalled();
        });

        it('a click while a menu is open dismisses it instead of pausing', () => {
            jest.useFakeTimers();
            component.toggleMenu('settings');
            expect(component.anyMenuOpen()).toBe(true);

            surface.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            jest.advanceTimersByTime(1000);

            expect(component.anyMenuOpen()).toBe(false);
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
        });

        it('an outside pointerdown closes open menus', () => {
            component.toggleMenu('settings');
            expect(component.anyMenuOpen()).toBe(true);

            document.body.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            expect(component.anyMenuOpen()).toBe(false);
        });

        it('keeps menus open for pointerdown inside the sibling controls root', () => {
            const controlsRoot = fixture.nativeElement as HTMLElement;
            const popoverChild = document.createElement('button');
            controlsRoot.appendChild(popoverChild);
            document.body.appendChild(controlsRoot);
            component.toggleMenu('settings');

            popoverChild.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            expect(component.anyMenuOpen()).toBe(true);

            document.body.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            expect(component.anyMenuOpen()).toBe(false);
        });

        it('an outside pointerdown with no open menus is a no-op', () => {
            expect(component.anyMenuOpen()).toBe(false);
            document.body.dispatchEvent(
                new MouseEvent('pointerdown', { bubbles: true })
            );
            expect(component.anyMenuOpen()).toBe(false);
        });
    });

    describe('fullscreen', () => {
        beforeEach(() => {
            setCapabilities({ fullscreen: true });
            fixture.detectChanges();
        });

        it('enters fullscreen on the surface and tracks the change event', async () => {
            await component.toggleFullscreen();
            expect(requestFullscreen).toHaveBeenCalledTimes(1);
            expect(component.isFullscreen()).toBe(true);
        });

        it('exits fullscreen when the surface is already fullscreen', async () => {
            fullscreenElement = surface;
            await component.toggleFullscreen();
            expect(exitFullscreen).toHaveBeenCalledTimes(1);
            expect(requestFullscreen).not.toHaveBeenCalled();
            expect(component.isFullscreen()).toBe(false);
        });

        it('uses native video fullscreen when the document cannot fullscreen the player', () => {
            const video = document.createElement('video');
            let supported = false;
            let displaying = false;
            const enter = jest.fn(() => {
                displaying = true;
                video.dispatchEvent(new Event('webkitbeginfullscreen'));
            });
            const exit = jest.fn(() => {
                displaying = false;
                video.dispatchEvent(new Event('webkitendfullscreen'));
            });
            Object.defineProperties(video, {
                webkitSupportsFullscreen: { get: () => supported },
                webkitDisplayingFullscreen: { get: () => displaying },
                webkitEnterFullscreen: { value: enter },
                webkitExitFullscreen: { value: exit },
            });
            surface.appendChild(video);
            const original = Object.getOwnPropertyDescriptor(
                document,
                'fullscreenEnabled'
            );
            Object.defineProperty(document, 'fullscreenEnabled', {
                configurable: true,
                value: false,
            });
            try {
                fixture.componentRef.setInput('fullscreenTarget', surface);
                fixture.componentRef.setInput(
                    'nativeFullscreenSurface',
                    surface
                );
                fixture.detectChanges();
                const host = fixture.nativeElement as HTMLElement;
                const button = host.querySelector<HTMLButtonElement>(
                    'button[aria-label="EMBEDDED_MPV.PLAYER.ENTER_FULLSCREEN"]'
                );
                expect(button).toHaveProperty('disabled', true);

                supported = true;
                video.dispatchEvent(new Event('loadedmetadata'));
                fixture.detectChanges();
                expect(button).toHaveProperty('disabled', false);
                button?.click();
                expect(enter).toHaveBeenCalledTimes(1);
                expect(requestFullscreen).not.toHaveBeenCalled();
                expect(component.isFullscreen()).toBe(true);

                displaying = false;
                video.dispatchEvent(new Event('webkitendfullscreen'));
                expect(component.isFullscreen()).toBe(false);

                button?.click();
                fixture.componentRef.setInput('showControls', false);
                fixture.detectChanges();
                expect(exit).toHaveBeenCalledTimes(1);
                expect(exitFullscreen).not.toHaveBeenCalled();
                expect(component.isFullscreen()).toBe(false);

                fixture.componentRef.setInput('showControls', true);
                supported = false;
                video.dispatchEvent(new Event('emptied'));
                fixture.detectChanges();
                expect(
                    host.querySelector(
                        'button[aria-label="EMBEDDED_MPV.PLAYER.ENTER_FULLSCREEN"]'
                    )
                ).toHaveProperty('disabled', true);
            } finally {
                if (original) {
                    Object.defineProperty(
                        document,
                        'fullscreenEnabled',
                        original
                    );
                } else {
                    Reflect.deleteProperty(document, 'fullscreenEnabled');
                }
            }
        });

        it('puts a host-supplied fullscreen target into fullscreen instead of the surface', async () => {
            const target = document.createElement('div');
            const requestTargetFullscreen = jest.fn(async () => {
                fullscreenElement = target;
                document.dispatchEvent(new Event('fullscreenchange'));
            });
            target.requestFullscreen = requestTargetFullscreen;
            fixture.componentRef.setInput('fullscreenTarget', target);
            fixture.detectChanges();

            await component.toggleFullscreen();
            expect(requestTargetFullscreen).toHaveBeenCalledTimes(1);
            expect(requestFullscreen).not.toHaveBeenCalled();
            expect(component.isFullscreen()).toBe(true);

            await component.toggleFullscreen();
            expect(exitFullscreen).toHaveBeenCalledTimes(1);
            expect(component.isFullscreen()).toBe(false);
        });

        it('adopts a fullscreen target that is already fullscreen when it attaches', () => {
            // Controls remounted for the next episode attach inside the
            // host's still-active fullscreen; no fullscreenchange fires for
            // that, so the state has to come from the sync on attach.
            const target = document.createElement('div');
            fullscreenElement = target;
            expect(component.isFullscreen()).toBe(false);

            fixture.componentRef.setInput('fullscreenTarget', target);
            fixture.detectChanges();

            expect(component.isFullscreen()).toBe(true);
        });

        it('does nothing when the engine does not support fullscreen', async () => {
            setCapabilities({ fullscreen: false });
            fixture.detectChanges();

            await component.toggleFullscreen();
            expect(requestFullscreen).not.toHaveBeenCalled();
        });

        it('restores the fullscreen cursor when controls are disabled', () => {
            jest.useFakeTimers();
            surface.style.cursor = 'crosshair';
            fullscreenElement = surface;
            document.dispatchEvent(new Event('fullscreenchange'));
            setState({ status: 'playing' });
            fixture.detectChanges();
            jest.advanceTimersByTime(10000);
            fixture.detectChanges();
            expect(component.hideCursor()).toBe(true);
            const host = fixture.nativeElement as HTMLElement;
            expect(
                host.classList.contains('player-controls-host--cursor-hidden')
            ).toBe(true);
            expect(surface.style.cursor).toBe('none');
            fixture.componentRef.setInput('showControls', false);
            fixture.detectChanges();
            expect(component.hideCursor()).toBe(false);
            expect(surface.style.cursor).toBe('crosshair');
        });
    });

    describe('keyboard shortcuts', () => {
        it.each(['loading', 'error'] as const)(
            'does not consume or toggle playback while status is %s',
            (status) => {
                setState({ status });
                fixture.detectChanges();

                expect(pressKey(' ')).toBe(false);
                expect(pressKey('k')).toBe(false);
                expect(fake.commands.togglePlay).not.toHaveBeenCalled();
            }
        );

        it('Escape closes an open menu', () => {
            component.toggleMenu('settings');
            expect(component.anyMenuOpen()).toBe(true);

            pressKey('Escape');
            expect(component.anyMenuOpen()).toBe(false);
        });

        it('f toggles fullscreen', () => {
            expect(pressKey('f')).toBe(false);
            expect(requestFullscreen).not.toHaveBeenCalled();

            setCapabilities({ fullscreen: true });
            fixture.detectChanges();

            expect(pressKey('f')).toBe(true);
            expect(requestFullscreen).toHaveBeenCalledTimes(1);
        });

        it('arrow left/right seek by ±5 seconds', () => {
            setCapabilities({ seek: true });
            setState({ canSeek: true, durationSeconds: 600 });
            fixture.detectChanges();

            expect(pressKey('ArrowRight')).toBe(true);
            expect(fake.commands.seekBy).toHaveBeenCalledWith(5);

            expect(pressKey('ArrowLeft')).toBe(true);
            expect(fake.commands.seekBy).toHaveBeenCalledWith(-5);
        });

        it('arrow down lowers the volume and flashes feedback', () => {
            setCapabilities({ volume: true });
            fixture.detectChanges();
            expect(pressKey('ArrowDown')).toBe(true);

            expect(fake.commands.setVolume).toHaveBeenCalledWith(0.95);
            expect(component.feedback.current()?.label).toBe('95%');
        });

        it('m mutes the player', () => {
            setCapabilities({ volume: true });
            fixture.detectChanges();
            expect(pressKey('m')).toBe(true);
            expect(fake.commands.setVolume).toHaveBeenCalledWith(0);
            expect(component.displayVolume()).toBe(0);
        });

        it('ignores playback shortcuts while shortcuts are disabled', () => {
            setCapabilities({ volume: true });
            fixture.componentRef.setInput('shortcutsEnabled', false);
            fixture.detectChanges();

            pressKey(' ');
            pressKey('m');
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
            expect(fake.commands.setVolume).not.toHaveBeenCalled();
        });
    });

    describe('episode navigation', () => {
        it('emits only when a previous/next episode exists', () => {
            const previous = jest.fn();
            const next = jest.fn();
            component.previousEpisodeRequested.subscribe(previous);
            component.nextEpisodeRequested.subscribe(next);

            component.requestPreviousEpisode();
            component.requestNextEpisode();
            expect(previous).not.toHaveBeenCalled();
            expect(next).not.toHaveBeenCalled();

            setState({ canPreviousEpisode: true, canNextEpisode: true });
            fixture.detectChanges();

            component.requestPreviousEpisode();
            component.requestNextEpisode();
            expect(previous).toHaveBeenCalledTimes(1);
            expect(next).toHaveBeenCalledTimes(1);
        });
    });
});
