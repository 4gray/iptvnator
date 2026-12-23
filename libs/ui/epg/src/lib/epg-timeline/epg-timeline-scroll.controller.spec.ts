import type { Mock, MockInstance } from 'vitest';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    programsFocusKey,
    TimelineScrollController,
} from './epg-timeline-scroll.controller';
import {
    buildTimelineAxis,
    buildTimelineBlocks,
    hasProgramsForDateKey,
    TIMELINE_MINUTE_MS,
    TimelineBlock,
} from './epg-timeline.utils';
import { getTodayEpgDateKey } from '../epg-date';

function programAt(
    startOffsetMin: number,
    durationMin: number,
    title = 'P'
): EpgProgram {
    const start = new Date(Date.now() + startOffsetMin * 60_000);
    const stop = new Date(start.getTime() + durationMin * 60_000);
    return {
        start: start.toISOString(),
        stop: stop.toISOString(),
        channel: 'ch',
        title,
        desc: null,
        category: null,
    };
}

describe('TimelineScrollController', () => {
    describe('programsFocusKey (channel-change auto-focus identity)', () => {
        const programFor = (channel: string): EpgProgram => ({
            ...programAt(0, 60),
            channel,
        });

        it('is empty for an empty programme set so no focus is attempted', () => {
            expect(programsFocusKey([])).toBe('');
        });

        it('is stable for the same programme set (no re-jump on re-render)', () => {
            const programs = [programFor('a'), programFor('a')];
            expect(programsFocusKey(programs)).toBe(
                programsFocusKey([...programs])
            );
        });

        it('differs when the channel changes (re-focus on channel switch)', () => {
            expect(programsFocusKey([programFor('alpha')])).not.toBe(
                programsFocusKey([programFor('beta')])
            );
        });
    });

    describe('focusCurrentProgram (target selection)', () => {
        const axisStartMs = Date.UTC(2026, 0, 1);
        const nowMs = axisStartMs + 3 * TIMELINE_MINUTE_MS;
        const currentBlock: TimelineBlock = {
            program: programAt(0, 2),
            key: 'current',
            startMs: axisStartMs + TIMELINE_MINUTE_MS,
            stopMs: axisStartMs + 3 * TIMELINE_MINUTE_MS,
            when: 'now',
            offsetMin: 1,
            durationMin: 2,
        };

        function controllerWith(
            blocks: readonly TimelineBlock[]
        ): TimelineScrollController {
            return new TimelineScrollController({
                ribbon: () => undefined,
                scale: () => 1,
                axis: () => ({
                    startMs: axisStartMs,
                    endMs: axisStartMs + 24 * 60 * TIMELINE_MINUTE_MS,
                }),
                blocks: () => blocks,
                nowMs: () => nowMs,
                viewDayKey: () => '2026-01-01',
                commitDay: () => undefined,
                hasProgramsForDay: () => true,
            });
        }

        it('centres the midpoint of the current programme', () => {
            const controller = controllerWith([currentBlock]);
            const scrollSpy = vi
                .spyOn(controller, 'scrollToOffset')
                .mockImplementation(() => undefined);

            controller.focusCurrentProgram(false);

            expect(scrollSpy).toHaveBeenCalledWith(2, 0.5, false);
        });

        it('keeps a cross-midnight live programme focused on today', () => {
            const todayStart = new Date(2026, 10, 16).getTime();
            const now = todayStart + (23 * 60 + 40) * TIMELINE_MINUTE_MS;
            const live: TimelineBlock = {
                ...currentBlock,
                startMs: now - 2 * TIMELINE_MINUTE_MS,
                stopMs: now + 58 * TIMELINE_MINUTE_MS,
            };
            const controller = new TimelineScrollController({
                ribbon: () => undefined,
                scale: () => 1,
                axis: () => ({
                    startMs: todayStart,
                    endMs: todayStart + 2 * 24 * 60 * TIMELINE_MINUTE_MS,
                }),
                blocks: () => [live],
                nowMs: () => now,
                viewDayKey: () => '2026-11-16',
                commitDay: () => undefined,
                hasProgramsForDay: () => true,
            });
            const scrollSpy = vi
                .spyOn(controller, 'scrollToOffset')
                .mockImplementation(() => undefined);

            controller.focusCurrentProgram(false);

            expect(scrollSpy).toHaveBeenCalledWith(23 * 60 + 40, 0.5, false);
        });


        it('centres now when no programme is currently airing', () => {
            const controller = controllerWith([
                { ...currentBlock, when: 'future' },
            ]);
            const scrollSpy = vi
                .spyOn(controller, 'scrollToOffset')
                .mockImplementation(() => undefined);

            controller.focusCurrentProgram(false);

            expect(scrollSpy).toHaveBeenCalledWith(3, 0.5, false);
        });
    });

    describe('maybeAutoFocus (channel-select centring)', () => {
        let programs: EpgProgram[];
        let controller: TimelineScrollController;
        let ribbon: HTMLElement | undefined;
        let frames: FrameRequestCallback[];
        let scrollSpy: MockInstance;
        let commitDaySpy: Mock;
        let dateNowSpy: MockInstance;

        beforeEach(() => {
            programs = [];
            frames = [];
            vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) =>
                frames.push(cb)
            );
            const nowMs = Date.now();
            dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(nowMs);
            commitDaySpy = vi.fn();
            controller = new TimelineScrollController({
                ribbon: () => ribbon,
                scale: () => 1,
                axis: () => buildTimelineAxis(programs, nowMs),
                blocks: () =>
                    buildTimelineBlocks(
                        programs,
                        buildTimelineAxis(programs, nowMs),
                        nowMs
                    ),
                nowMs: () => nowMs,
                viewDayKey: () => 'today',
                commitDay: commitDaySpy,
                hasProgramsForDay: (dayKey) =>
                    hasProgramsForDateKey(programs, dayKey),
            });
            scrollSpy = vi.spyOn(controller, 'scrollToOffset');
        });

        afterEach(() => dateNowSpy.mockRestore());

        function focus(
            scroller: HTMLElement | undefined,
            next: EpgProgram[] = programs
        ): void {
            programs = next; // keep axis/blocks accessors in sync with the arg
            ribbon = scroller;
            controller.maybeAutoFocus(scroller, next);
        }

        it('centres the current programme instantly (no scroll animation)', () => {
            focus({} as HTMLElement, [programAt(0, 120, 'Now')]);

            expect(scrollSpy).toHaveBeenCalledTimes(1);
            const [, frac, smooth] = scrollSpy.mock.calls[0];
            expect(frac).toBe(0.5); // centred in the viewport
            expect(smooth).toBe(false); // instant, no animation
        });

        it('does not re-focus while the same channel stays loaded', () => {
            const p = [programAt(0, 120, 'Now')];
            const scroller = {} as HTMLElement;
            focus(scroller, p);
            focus(scroller, p); // host re-emits same data / now-tick
            expect(scrollSpy).toHaveBeenCalledTimes(1);
        });

        it('restores position when the same channel ribbon remounts (collapse then expand)', () => {
            // Collapse → expand recreates the ribbon as a *new* element at
            // scrollLeft 0, so re-centre the viewed programme — but WITHOUT
            // committing a day, so a user parked on another day is not snapped.
            const p = [programAt(0, 120, 'Now')];
            const initial = document.createElement('div');
            const restored = document.createElement('div');
            initial.scrollTo = vi.fn();
            restored.scrollTo = vi.fn();
            focus(initial, p);
            focus(undefined, p); // Collapse before the pending frame runs.
            frames[0](0);
            expect(initial.scrollTo).not.toHaveBeenCalled();

            focus(restored, p);
            frames[1](16);
            expect(restored.scrollTo).toHaveBeenCalledTimes(1);
            expect(scrollSpy).toHaveBeenCalledTimes(2);
            expect(commitDaySpy).toHaveBeenCalledTimes(1); // only the initial focus
        });

        it('re-focuses when the channel changes', () => {
            const scroller = {} as HTMLElement;
            focus(scroller, [{ ...programAt(0, 120, 'A'), channel: 'a' }]);
            focus(scroller, [{ ...programAt(0, 120, 'B'), channel: 'b' }]);
            expect(scrollSpy).toHaveBeenCalledTimes(2);
        });

        it('does not focus or snap to today when today has no programmes', () => {
            // Programmes only three days out → today is empty; auto-focus must
            // leave the user's day navigation alone instead of forcing today —
            // even across a collapse/expand remount (a new scroller element).
            const p = [programAt(3 * 1440, 60)];
            focus({} as HTMLElement, p);
            focus({} as HTMLElement, p); // remount → still no focus/snap
            expect(scrollSpy).not.toHaveBeenCalled();
            expect(commitDaySpy).not.toHaveBeenCalled();
        });

        it('asks the host whether today has programmes, so the display offset counts', () => {
            // Raw dates sit three days out, but the host's predicate applies
            // the EPG display offset and says today is covered: the controller
            // must trust it rather than re-checking the raw dates itself.
            const nowMs = Date.now();
            const p = [programAt(3 * 1440, 60)];
            const commitDay = vi.fn();
            const offsetAware = new TimelineScrollController({
                ribbon: () => undefined,
                scale: () => 1,
                axis: () => buildTimelineAxis(p, nowMs),
                blocks: () =>
                    buildTimelineBlocks(p, buildTimelineAxis(p, nowMs), nowMs),
                nowMs: () => nowMs,
                viewDayKey: () => 'today',
                commitDay,
                hasProgramsForDay: () => true,
            });
            const scroll = vi
                .spyOn(offsetAware, 'scrollToOffset')
                .mockImplementation(() => undefined);

            offsetAware.maybeAutoFocus({} as HTMLElement, p);

            expect(commitDay).toHaveBeenCalledWith(getTodayEpgDateKey());
            expect(scroll).toHaveBeenCalledTimes(1);
        });

        it('skips focus entirely when the ribbon is not mounted', () => {
            focus(undefined, [programAt(0, 120, 'Now')]);
            expect(scrollSpy).not.toHaveBeenCalled();
        });
    });

    describe('onRibbonScroll (gap-day handling)', () => {
        let rafSpy: MockInstance;
        let nowMs: number;
        let programs: EpgProgram[];
        let scroller: { scrollLeft: number; clientWidth: number };

        beforeEach(() => {
            rafSpy = vi
                .spyOn(window, 'requestAnimationFrame')
                .mockImplementation((cb: FrameRequestCallback) => {
                    cb(0);
                    return 1;
                });
            nowMs = Date.now();
            programs = [programAt(0, 120, 'Now')];
            // Centre the viewport on "now" (today) — a real, in-axis day-key.
            const axis = buildTimelineAxis(programs, nowMs);
            scroller = {
                scrollLeft: (nowMs - axis.startMs) / TIMELINE_MINUTE_MS,
                clientWidth: 0,
            };
        });

        afterEach(() => rafSpy.mockRestore());

        function controllerWith(
            hasProgramsForDay: (dayKey: string) => boolean,
            commitDay: Mock
        ): TimelineScrollController {
            return new TimelineScrollController({
                ribbon: () => scroller as unknown as HTMLElement,
                scale: () => 1,
                axis: () => buildTimelineAxis(programs, nowMs),
                blocks: () =>
                    buildTimelineBlocks(
                        programs,
                        buildTimelineAxis(programs, nowMs),
                        nowMs
                    ),
                nowMs: () => nowMs,
                viewDayKey: () => 'today',
                commitDay,
                hasProgramsForDay,
            });
        }

        it('commits the centred day when it has programmes', () => {
            const commitDay = vi.fn();
            controllerWith(() => true, commitDay).onRibbonScroll();
            expect(commitDay).toHaveBeenCalledTimes(1);
        });

        it('does not commit a gap day (keeps the ribbon mounted mid-scroll)', () => {
            const commitDay = vi.fn();
            controllerWith(() => false, commitDay).onRibbonScroll();
            expect(commitDay).not.toHaveBeenCalled();
        });
    });
});
