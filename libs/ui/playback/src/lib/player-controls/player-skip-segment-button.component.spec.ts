import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import type {
    PlayerController,
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerSkipSegment,
} from './player-controls.model';
import { PlayerSkipSegmentButtonComponent } from './player-skip-segment-button.component';

describe('PlayerSkipSegmentButtonComponent', () => {
    let fixture: ComponentFixture<PlayerSkipSegmentButtonComponent>;
    let state: WritableSignal<PlayerControlsState>;
    let seekTo: ReturnType<typeof vi.fn>;

    const segments: PlayerSkipSegment[] = [
        { kind: 'recap', startSeconds: 0, endSeconds: 40 },
        { kind: 'intro', startSeconds: 60, endSeconds: 110 },
    ];
    const button = () =>
        fixture.nativeElement.querySelector(
            '[data-test-id="player-controls-skip-segment"]'
        ) as HTMLButtonElement | null;
    const undoButton = () =>
        fixture.nativeElement.querySelector(
            '[data-test-id="player-controls-skip-undo"]'
        ) as HTMLButtonElement | null;
    const at = (positionSeconds: number) => {
        state.set({
            ...createEmptyControlsState(),
            status: 'playing',
            canSeek: true,
            durationSeconds: 1500,
            positionSeconds,
        });
        fixture.detectChanges();
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                PlayerSkipSegmentButtonComponent,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            EMBEDDED_MPV: {
                PLAYER: {
                    SKIP_INTRO: 'Skip intro',
                    SKIP_RECAP: 'Skip recap',
                    SKIP_UNDO: 'Undo',
                    SKIP_DONE: 'Skipped. Press S to undo.',
                },
            },
        });
        translate.use('en');

        state = signal(createEmptyControlsState());
        seekTo = vi.fn();
        const controller: PlayerController = {
            capabilities: signal({
                ...DEFAULT_PLAYER_CAPABILITIES,
                seek: true,
            }),
            state,
            commands: { seekTo } as unknown as PlayerControlsCommands,
        };
        fixture = TestBed.createComponent(PlayerSkipSegmentButtonComponent);
        fixture.componentRef.setInput('controller', controller);
        fixture.componentRef.setInput('segments', segments);
        at(0);
    });

    afterEach(() => fixture.destroy());

    it('shows "Skip intro" during the intro and seeks to its end', () => {
        fixture.componentRef.setInput('raised', true);
        at(75);
        expect(button()?.textContent).toContain('Skip intro');

        button()?.click();

        expect(seekTo).toHaveBeenCalledWith(110);
    });

    it('names the recap and renders nothing between segments', () => {
        at(5);
        expect(button()?.textContent).toContain('Skip recap');

        at(50);
        expect(button()).toBeNull();
    });

    it('rises above the dock while the controls are shown', () => {
        const host = fixture.nativeElement as HTMLElement;
        expect(host.classList).not.toContain('player-skip--raised');

        fixture.componentRef.setInput('raised', true);
        fixture.detectChanges();

        expect(host.classList).toContain('player-skip--raised');
    });

    it('jumps past an auto-skip intro on its own, once, with no button', () => {
        fixture.componentRef.setInput(
            'segments',
            segments.map((segment) => ({ ...segment, autoSkip: true }))
        );
        at(62);

        expect(button()).toBeNull();
        expect(seekTo).toHaveBeenCalledTimes(1);
        expect(seekTo).toHaveBeenCalledWith(110);

        at(63);
        expect(seekTo).toHaveBeenCalledTimes(1);
    });

    it('swaps to "Undo" after a skip and seeks back when pressed', () => {
        fixture.componentRef.setInput('raised', true);
        at(75);
        button()?.click();
        at(110);

        expect(button()).toBeNull();
        expect(undoButton()?.textContent).toContain('Undo');
        undoButton()?.click();
        fixture.detectChanges();

        expect(seekTo).toHaveBeenLastCalledWith(75);
        expect(undoButton()).toBeNull();
    });

    it('shows "Undo" beside the next skip when segments touch', () => {
        fixture.componentRef.setInput('segments', [
            { kind: 'recap', startSeconds: 0, endSeconds: 40 },
            { kind: 'intro', startSeconds: 40, endSeconds: 110 },
        ]);
        at(5);
        button()?.click();
        at(40);

        expect(button()?.textContent).toContain('Skip intro');
        expect(undoButton()).not.toBeNull();
        // Screen readers hear both: the skip can be taken back, and the
        // next one is on offer.
        expect(
            (
                fixture.nativeElement.querySelector(
                    '[data-test-id="player-controls-skip-status"]'
                ) as HTMLElement
            ).textContent
                ?.replace(/\s+/g, ' ')
                .trim()
        ).toBe('Undo. Skip intro');
    });

    it('announces the offer and a finished skip to screen readers', () => {
        const status = () =>
            (
                fixture.nativeElement.querySelector(
                    '[data-test-id="player-controls-skip-status"]'
                ) as HTMLElement
            ).textContent?.trim();
        fixture.componentRef.setInput('raised', true);
        at(50);
        expect(status()).toBe('');

        at(75);
        expect(status()).toBe('Skip intro');

        button()?.click();
        at(110);
        expect(status()).toBe('Skipped. Press S to undo.');
    });

    it('hides after the first seconds of a segment while the dock is hidden', () => {
        at(62);
        expect(button()).not.toBeNull();

        at(75);
        expect(button()).toBeNull();
    });

    it('yields to the settings panel', () => {
        at(62);
        fixture.componentRef.setInput('settingsOpen', true);
        fixture.detectChanges();

        expect(button()).toBeNull();
    });
});
