import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

interface FakeController {
    controller: PlayerController;
    capabilities: WritableSignal<PlayerControlsCapabilities>;
    state: WritableSignal<PlayerControlsState>;
    commands: jest.Mocked<PlayerControlsCommands>;
}

const PLAYER_CONTROLS_STYLE_SOURCE = readFileSync(
    resolve(
        process.cwd(),
        'libs/ui/playback/src/lib/player-controls/player-controls.component.scss'
    ),
    'utf8'
);
const PLAYER_TIMELINE_STYLE_SOURCE = readFileSync(
    resolve(
        process.cwd(),
        'libs/ui/playback/src/lib/player-controls/player-timeline.component.scss'
    ),
    'utf8'
);

function createFakeController(): FakeController {
    const capabilities = signal({ ...DEFAULT_PLAYER_CAPABILITIES });
    const state = signal(createEmptyControlsState());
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
    return {
        controller: { capabilities, state, commands },
        capabilities,
        state,
        commands,
    };
}

describe('PlayerControlsComponent capability contract', () => {
    const fixtures: ComponentFixture<PlayerControlsComponent>[] = [];
    const surfaces: HTMLElement[] = [];

    beforeEach(async () => {
        localStorage.removeItem('volume');
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
    });

    afterEach(() => {
        for (const fixture of fixtures.splice(0)) {
            fixture.destroy();
        }
        for (const surface of surfaces.splice(0)) {
            surface.remove();
        }
    });

    function createControls(
        fake: FakeController,
        surface: HTMLElement | null = null
    ): ComponentFixture<PlayerControlsComponent> {
        const fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', fake.controller);
        if (surface) {
            fixture.componentRef.setInput('playerSurface', surface);
        }
        fixture.detectChanges();
        fixtures.push(fixture);
        return fixture;
    }

    function createSurface(): HTMLElement {
        const surface = document.createElement('div');
        document.body.appendChild(surface);
        surfaces.push(surface);
        return surface;
    }

    function pressKey(key: string): boolean {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
        });
        document.dispatchEvent(event);
        return event.defaultPrevented;
    }

    it('lets the compact action cluster wrap instead of clipping or scrolling', () => {
        const narrowActionsRule =
            PLAYER_CONTROLS_STYLE_SOURCE.match(
                /\.player-controls__actions\s*\{([\s\S]*?)\}/g
            )?.at(-1) ?? '';

        expect(PLAYER_CONTROLS_STYLE_SOURCE).toContain(
            '@container player-controls (max-width: 719px)'
        );
        expect(narrowActionsRule).toContain('flex-wrap: wrap');
        expect(narrowActionsRule).toContain('overflow: visible');
        expect(narrowActionsRule).not.toContain('overflow-x: auto');
    });

    it('routes shortcuts to the player the user interacted with most recently', () => {
        const first = createFakeController();
        const second = createFakeController();
        createControls(first, createSurface());
        const secondSurface = createSurface();
        const secondFixture = createControls(second, secondSurface);

        pressKey('k');
        expect(first.commands.togglePlay).toHaveBeenCalledTimes(1);
        expect(second.commands.togglePlay).not.toHaveBeenCalled();

        secondSurface.dispatchEvent(new MouseEvent('pointermove'));
        pressKey('k');
        expect(first.commands.togglePlay).toHaveBeenCalledTimes(1);
        expect(second.commands.togglePlay).toHaveBeenCalledTimes(1);

        secondFixture.destroy();
        fixtures.splice(fixtures.indexOf(secondFixture), 1);
        pressKey('k');
        expect(first.commands.togglePlay).toHaveBeenCalledTimes(2);
    });

    it('requires the volume capability for volume shortcuts', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);

        expect(pressKey('ArrowDown')).toBe(false);
        expect(pressKey('m')).toBe(false);
        expect(fake.commands.setVolume).not.toHaveBeenCalled();

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            volume: true,
        });
        fixture.detectChanges();
        expect(pressKey('ArrowDown')).toBe(true);
        expect(fake.commands.setVolume).toHaveBeenCalledWith(0.95);
    });

    it.each(['dialog', 'alertdialog'])(
        'leaves focused %s regions in charge of scrolling while a player is mounted',
        (role) => {
            const fake = createFakeController();
            fake.capabilities.set({
                ...DEFAULT_PLAYER_CAPABILITIES,
                volume: true,
                seek: true,
                fullscreen: true,
            });
            fake.state.update((state) => ({ ...state, canSeek: true }));
            createControls(fake, createSurface());
            const dialog = createSurface();
            dialog.setAttribute('role', role);
            const region = document.createElement('div');
            region.tabIndex = 0;
            region.setAttribute('role', 'region');
            dialog.appendChild(region);
            region.focus();
            // Ignore controller initialization before the user presses keys.
            fake.commands.setVolume.mockClear();

            for (const key of [
                ' ',
                'k',
                'ArrowUp',
                'ArrowDown',
                'ArrowLeft',
                'ArrowRight',
                'f',
                'm',
            ]) {
                const event = new KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                });
                region.dispatchEvent(event);
                expect(event.defaultPrevented).toBe(false);
            }
            expect(fake.commands.togglePlay).not.toHaveBeenCalled();
            expect(fake.commands.seekBy).not.toHaveBeenCalled();
            expect(fake.commands.setVolume).not.toHaveBeenCalled();

            dialog.remove();
            expect(pressKey('ArrowDown')).toBe(true);
            expect(fake.commands.setVolume).toHaveBeenCalledWith(0.95);
        }
    );

    it('applies persisted volume before reconciling the first controller snapshot', () => {
        localStorage.setItem('volume', '0.3');
        const fake = createFakeController();
        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            volume: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            volume: 1,
        });

        const fixture = createControls(fake);

        expect(fake.commands.setVolume).toHaveBeenCalledTimes(1);
        expect(fake.commands.setVolume).toHaveBeenCalledWith(0.3);
        expect(fixture.componentInstance.displayVolume()).toBe(0.3);
    });

    it('requires both seek capability and seekable state for seek shortcuts', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);
        fake.state.set({
            ...createEmptyControlsState(),
            canSeek: true,
            durationSeconds: 600,
        });
        fixture.detectChanges();

        expect(pressKey('ArrowRight')).toBe(false);
        expect(fake.commands.seekBy).not.toHaveBeenCalled();

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            seek: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            canSeek: false,
            durationSeconds: 600,
        });
        fixture.detectChanges();
        expect(pressKey('ArrowRight')).toBe(false);
        expect(fake.commands.seekBy).not.toHaveBeenCalled();

        fake.state.set({
            ...createEmptyControlsState(),
            canSeek: true,
            durationSeconds: 600,
        });
        fixture.detectChanges();
        expect(pressKey('ArrowRight')).toBe(true);
        expect(fake.commands.seekBy).toHaveBeenCalledWith(5);
    });

    it('closes menus when their runtime availability disappears', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);
        const component = fixture.componentInstance;
        const root = fixture.nativeElement as HTMLElement;

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            audioTracks: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            audioTracks: [
                { id: 1, label: 'English', selected: true },
                { id: 2, label: 'German', selected: false },
            ],
        });
        fixture.detectChanges();
        root.querySelector<HTMLButtonElement>(
            '[data-test-id="player-controls-settings-button"]'
        )?.click();
        expect(component.menus.settingsOpen()).toBe(true);

        fake.state.set({
            ...createEmptyControlsState(),
            audioTracks: [{ id: 1, label: 'English', selected: true }],
        });
        fixture.detectChanges();
        expect(component.anyMenuOpen()).toBe(false);

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            playbackSpeed: true,
        });
        fixture.detectChanges();
        root.querySelector<HTMLButtonElement>(
            '[data-test-id="player-controls-settings-button"]'
        )?.click();
        expect(component.menus.settingsOpen()).toBe(true);

        fake.capabilities.set({ ...DEFAULT_PLAYER_CAPABILITIES });
        fixture.detectChanges();
        expect(component.anyMenuOpen()).toBe(false);

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            volume: true,
        });
        fixture.detectChanges();
        component.volumeInteractions.hoverEnter();
        expect(component.menus.volumeOpen()).toBe(true);

        fixture.componentRef.setInput('showControls', false);
        fixture.detectChanges();
        expect(component.anyMenuOpen()).toBe(false);
    });

    it('renders the quality menu with Auto and routes level selection', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);
        const component = fixture.componentInstance;

        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            qualityLevels: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            qualityLevels: [
                { id: 0, label: '1080p', selected: false },
                { id: 1, label: '720p', selected: false },
            ],
            qualityAutoEnabled: true,
        });
        fixture.detectChanges();

        const root = fixture.nativeElement as HTMLElement;
        const trigger = root.querySelector<HTMLButtonElement>(
            '[data-test-id="player-controls-settings-button"]'
        );
        expect(trigger).not.toBeNull();
        trigger?.click();
        fixture.detectChanges();
        expect(component.menus.settingsOpen()).toBe(true);

        const entries = Array.from(
            root.querySelectorAll<HTMLButtonElement>(
                '[data-test-id="player-settings-quality"] .player-settings__option'
            )
        );
        expect(entries.map((entry) => entry.textContent?.trim())).toEqual([
            'EMBEDDED_MPV.PLAYER.QUALITY_AUTOcheck',
            '1080p',
            '720p',
        ]);
        expect(entries[0].getAttribute('aria-checked')).toBe('true');

        entries[2].click();
        fixture.detectChanges();
        expect(fake.commands.setQualityLevel).toHaveBeenCalledWith(1);
        // The panel stays open so the next level can be compared in place.
        expect(component.menus.settingsOpen()).toBe(true);

        fake.state.set({
            ...createEmptyControlsState(),
            qualityLevels: [{ id: 0, label: '1080p', selected: false }],
        });
        fixture.detectChanges();
        expect(component.anyMenuOpen()).toBe(false);
        expect(
            root.querySelector(
                '[data-test-id="player-controls-settings-button"]'
            )
        ).toBeNull();
    });

    it('hides the scrub slider without hiding live and recording status', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);
        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            recording: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            isLive: true,
            recording: {
                active: true,
                elapsedSeconds: 12,
                message: null,
            },
        });
        fixture.detectChanges();

        const root = fixture.nativeElement as HTMLElement;
        expect(
            root.querySelector('.player-controls__slider--timeline')
        ).toBeNull();
        expect(
            root.querySelector('.player-controls__live-badge')
        ).not.toBeNull();
        expect(
            root.querySelector('.player-controls__recording-status')
                ?.textContent
        ).toContain('REC 0:12');
    });

    it('renders error_outline instead of check_circle when recording state carries an error', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);
        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            recording: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            isLive: true,
            recording: {
                active: false,
                elapsedSeconds: 0,
                message: 'This stream format is not supported for DVR recording.',
                error: true,
            },
        });
        fixture.detectChanges();

        const root = fixture.nativeElement as HTMLElement;
        const status = root.querySelector('.player-controls__recording-status');
        expect(status).not.toBeNull();
        expect(
            status?.classList.contains('player-controls__recording-status--error')
        ).toBe(true);
        expect(status?.querySelector('mat-icon')?.textContent?.trim()).toBe(
            'error_outline'
        );
        expect(status?.textContent).toContain(
            'This stream format is not supported for DVR recording.'
        );

        fake.state.set({
            ...createEmptyControlsState(),
            isLive: true,
            recording: {
                active: false,
                elapsedSeconds: 0,
                message: 'Saved to /recordings/news.ts',
                error: false,
            },
        });
        fixture.detectChanges();

        const savedStatus = root.querySelector('.player-controls__recording-status');
        expect(
            savedStatus?.classList.contains(
                'player-controls__recording-status--error'
            )
        ).toBe(false);
        expect(savedStatus?.querySelector('mat-icon')?.textContent?.trim()).toBe(
            'check_circle'
        );
    });

    it('does not flash a saved recording across owner handoff', () => {
        const fake = createFakeController();
        const fixture = createControls(fake);
        fake.capabilities.set({
            ...DEFAULT_PLAYER_CAPABILITIES,
            recording: true,
        });
        fake.state.set({
            ...createEmptyControlsState(),
            recording: {
                active: false,
                elapsedSeconds: 0,
                message: null,
                transitionKey: 'session-1',
            },
        });
        fixture.detectChanges();
        fake.state.update((state) => ({
            ...state,
            recording: {
                ...state.recording,
                active: true,
                elapsedSeconds: 12,
            },
        }));
        fixture.detectChanges();
        expect(fixture.componentInstance.feedback.current()?.label).toBe(
            'EMBEDDED_MPV.PLAYER.RECORDING'
        );

        fake.state.set({
            ...createEmptyControlsState(),
            recording: {
                active: false,
                elapsedSeconds: 0,
                message: null,
                transitionKey: 'session-2',
            },
        });
        fixture.detectChanges();

        expect(fixture.componentInstance.feedback.current()).toBeNull();
    });

    it('zeroes the timeline range thumb only on devices with fine pointers and no coarse pointer', () => {
        const finePointerRules = PLAYER_TIMELINE_STYLE_SOURCE.match(
            /@media \(pointer: fine\) and \(not \(any-pointer: coarse\)\) \{([\s\S]*?)\n\}/
        )?.[1];
        expect(finePointerRules).toMatch(
            /\.player-controls__slider--timeline::-webkit-slider-thumb\s*\{[^}]*width:\s*0;[^}]*height:\s*0;/
        );
        expect(finePointerRules).toMatch(
            /\.player-controls__slider--timeline::-moz-range-thumb\s*\{[^}]*width:\s*0;[^}]*height:\s*0;/
        );
    });
});
