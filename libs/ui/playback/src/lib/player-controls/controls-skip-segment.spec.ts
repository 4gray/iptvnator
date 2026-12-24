import { WritableSignal, signal } from '@angular/core';
import {
    ControlsSkipSegment,
    SKIP_SEGMENT_END_MARGIN_SECONDS,
    SKIP_SEGMENT_IDLE_SECONDS,
    SKIP_SEGMENT_UNDO_MS,
    activeSkipSegment,
} from './controls-skip-segment';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
    PlayerSkipSegment,
} from './player-controls.model';

const recap: PlayerSkipSegment = {
    kind: 'recap',
    startSeconds: 0,
    endSeconds: 45,
};
const intro: PlayerSkipSegment = {
    kind: 'intro',
    startSeconds: 60,
    endSeconds: 120,
};

describe('activeSkipSegment', () => {
    it('finds the segment the position is inside', () => {
        expect(activeSkipSegment([recap, intro], 10)).toBe(recap);
        expect(activeSkipSegment([recap, intro], 60)).toBe(intro);
        expect(activeSkipSegment([recap, intro], 50)).toBeNull();
        expect(activeSkipSegment([recap, intro], 200)).toBeNull();
    });

    it('lets the button go just before the segment ends', () => {
        const nearEnd = intro.endSeconds - SKIP_SEGMENT_END_MARGIN_SECONDS;
        expect(activeSkipSegment([intro], nearEnd - 0.1)).toBe(intro);
        expect(activeSkipSegment([intro], nearEnd)).toBeNull();
    });

    it('ignores missing and non-finite segments', () => {
        expect(activeSkipSegment(null, 10)).toBeNull();
        expect(
            activeSkipSegment(
                [{ kind: 'intro', startSeconds: 0, endSeconds: NaN }],
                10
            )
        ).toBeNull();
    });
});

describe('ControlsSkipSegment', () => {
    let segments: WritableSignal<readonly PlayerSkipSegment[] | null>;
    let state: WritableSignal<PlayerControlsState>;
    let capabilities: WritableSignal<PlayerControlsCapabilities>;
    let showControls: WritableSignal<boolean>;
    let settingsOpen: WritableSignal<boolean>;
    let controlsVisible: WritableSignal<boolean>;
    let seekTo: ReturnType<typeof vi.fn<(seconds: number) => void>>;
    let skip: ControlsSkipSegment;

    const at = (
        positionSeconds: number,
        overrides: Partial<PlayerControlsState> = {}
    ) =>
        state.set({
            ...createEmptyControlsState(),
            canSeek: true,
            durationSeconds: 1500,
            positionSeconds,
            ...overrides,
        });

    beforeEach(() => {
        segments = signal([recap, intro]);
        state = signal(createEmptyControlsState());
        capabilities = signal({ ...DEFAULT_PLAYER_CAPABILITIES, seek: true });
        showControls = signal(true);
        settingsOpen = signal(false);
        controlsVisible = signal(true);
        seekTo = vi.fn<(seconds: number) => void>();
        skip = new ControlsSkipSegment({
            segments,
            state,
            capabilities,
            showControls,
            settingsOpen,
            controlsVisible,
            seekTo,
        });
        at(70);
    });

    it('offers to skip the intro while it plays and seeks to its end', () => {
        expect(skip.segment()).toBe(intro);
        expect(skip.labelKey()).toBe('EMBEDDED_MPV.PLAYER.SKIP_INTRO');

        skip.skip();

        expect(seekTo).toHaveBeenCalledWith(120);
    });

    it('names a recap as a recap', () => {
        at(5);
        expect(skip.segment()).toBe(recap);
        expect(skip.labelKey()).toBe('EMBEDDED_MPV.PLAYER.SKIP_RECAP');
    });

    it('never seeks past the end of a shorter file', () => {
        at(70, { durationSeconds: 100 });
        skip.skip();
        expect(seekTo).toHaveBeenCalledWith(100);
    });

    it('skips an auto-skip segment once on entry and offers no button', () => {
        segments.set([recap, { ...intro, autoSkip: true }]);
        at(65);

        expect(skip.buttonSegment()).toBeNull();
        skip.autoSkip();
        skip.autoSkip();
        expect(seekTo).toHaveBeenCalledTimes(1);
        expect(seekTo).toHaveBeenCalledWith(120);

        // Seeking back in to watch it never loops.
        at(70);
        skip.autoSkip();
        expect(seekTo).toHaveBeenCalledTimes(1);
    });

    it('leaves segments without the flag to the button', () => {
        expect(skip.buttonSegment()).toBe(intro);
        skip.autoSkip();
        expect(seekTo).not.toHaveBeenCalled();
    });

    it.each<[string, () => void]>([
        ['the engine cannot seek', () => at(70, { canSeek: false })],
        ['the stream is live', () => at(70, { isLive: true })],
        [
            'seeking is not a capability',
            () =>
                capabilities.set({
                    ...DEFAULT_PLAYER_CAPABILITIES,
                    seek: false,
                }),
        ],
        ['the host withholds the controls', () => showControls.set(false)],
        ['the settings panel is open', () => settingsOpen.set(true)],
        ['no segments are known', () => segments.set(null)],
    ])('stays hidden when %s', (_reason, apply) => {
        apply();

        expect(skip.segment()).toBeNull();
        skip.skip();
        expect(seekTo).not.toHaveBeenCalled();
    });

    it('keeps the button only for the first seconds while the controls are hidden', () => {
        controlsVisible.set(false);
        at(intro.startSeconds + SKIP_SEGMENT_IDLE_SECONDS - 1);
        expect(skip.buttonSegment()).toBe(intro);

        at(intro.startSeconds + SKIP_SEGMENT_IDLE_SECONDS + 1);
        expect(skip.buttonSegment()).toBeNull();
        // The S key follows the button: nothing on offer, nothing skipped.
        expect(skip.activate()).toBe(false);

        controlsVisible.set(true);
        expect(skip.buttonSegment()).toBe(intro);
    });

    it('closes the offer for this segment on Escape, and only then claims the key', () => {
        expect(skip.dismissIfVisible()).toBe(true);
        expect(skip.buttonSegment()).toBeNull();
        expect(skip.activate()).toBe(false);
        expect(skip.dismissIfVisible()).toBe(false);

        // The recap is another segment: its offer is untouched.
        at(5);
        expect(skip.buttonSegment()).toBe(recap);
    });

    describe('undo', () => {
        beforeEach(() => vi.useFakeTimers());
        afterEach(() => vi.useRealTimers());

        it('returns to where the viewer was, for a few seconds after a skip', () => {
            expect(skip.canUndo()).toBe(false);
            skip.skip();
            at(120);

            expect(skip.canUndo()).toBe(true);
            skip.undo();

            expect(seekTo).toHaveBeenLastCalledWith(70);
            expect(skip.canUndo()).toBe(false);
        });

        it('withdraws the offer after the undo window', () => {
            skip.skip();
            at(120);
            vi.advanceTimersByTime(SKIP_SEGMENT_UNDO_MS);

            expect(skip.canUndo()).toBe(false);
            skip.undo();
            expect(seekTo).toHaveBeenCalledTimes(1);
        });

        it('drops the offer when another episode starts', () => {
            skip.skip();
            segments.set([{ ...intro }]);

            expect(skip.canUndo()).toBe(false);
        });

        it('does not auto-skip again a segment the viewer returned to', () => {
            const auto = { ...intro, autoSkip: true };
            segments.set([auto]);
            at(61);
            skip.autoSkip();
            at(120);
            skip.undo();
            at(61);
            skip.autoSkip();

            expect(seekTo.mock.calls).toEqual([[120], [61]]);
        });

        it('keeps Undo, and the first return point, when the recap runs into the intro', () => {
            const adjacentIntro = { ...intro, startSeconds: 45 };
            segments.set([recap, adjacentIntro]);
            at(5);
            skip.skip();
            at(45);

            expect(skip.buttonSegment()).toBe(adjacentIntro);
            expect(skip.canUndo()).toBe(true);

            skip.skip();
            at(120);
            skip.undo();

            expect(seekTo.mock.calls).toEqual([[45], [120], [5]]);
        });

        it('lets the shortcut skip first and undo second', () => {
            expect(skip.activate()).toBe(true);
            at(120);
            expect(skip.activate()).toBe(true);
            expect(seekTo.mock.calls).toEqual([[120], [70]]);

            at(300);
            expect(skip.activate()).toBe(false);
        });
    });
});
