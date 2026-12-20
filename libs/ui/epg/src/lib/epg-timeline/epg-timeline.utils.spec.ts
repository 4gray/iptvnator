import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    buildTimelineAxis,
    buildTimelineBlocks,
    buildTimelineDayDividers,
    buildTimelineRenderItems,
    buildTimelineTicks,
    classifyTimelineWhen,
    dayKeyAtOffset,
    hasProgramsForDateKey,
    nearestDateKeyWithPrograms,
    nextTimelineZoomScale,
    TIMELINE_GROUP_EXPAND_ZOOM,
    TIMELINE_MINUTE_MS,
    TIMELINE_BLOCK_GAP_PX,
    TIMELINE_MIN_BLOCK_WIDTH_PX,
    TIMELINE_SQUEEZED_BLOCK_WIDTH_PX,
    TIMELINE_ZOOM_LEVELS,
    TimelineRenderBlock,
    TimelineRenderGroup,
    tierFor,
    timelineTickStepForScale,
    timelineZoomLevelForScale,
} from './epg-timeline.utils';

function localIso(
    year: number,
    month: number,
    day: number,
    hour: number,
    minute = 0
): string {
    return new Date(year, month - 1, day, hour, minute, 0, 0).toISOString();
}

function program(start: string, stop: string, title = 'P'): EpgProgram {
    return {
        start,
        stop,
        channel: 'ch',
        title,
        desc: null,
        category: null,
    };
}

const NOW = new Date(2026, 5, 28, 12, 0, 0, 0).getTime(); // 28 Jun 2026, 12:00 local

describe('epg-timeline.utils', () => {
    describe('buildTimelineAxis', () => {
        it('spans from the earliest start to the day after the latest stop', () => {
            const programs = [
                program(localIso(2026, 6, 27, 22), localIso(2026, 6, 28, 0)),
                program(localIso(2026, 6, 29, 20), localIso(2026, 6, 29, 23)),
            ];

            const axis = buildTimelineAxis(programs, NOW);

            expect(new Date(axis.startMs).getDate()).toBe(27);
            expect(new Date(axis.startMs).getHours()).toBe(0);
            // end is local midnight strictly after the last stop (30 Jun 00:00)
            expect(new Date(axis.endMs).getDate()).toBe(30);
            expect(new Date(axis.endMs).getHours()).toBe(0);
        });

        it('always includes the current day even without programmes', () => {
            const axis = buildTimelineAxis([], NOW);
            expect(axis.startMs).toBeLessThanOrEqual(NOW);
            expect(axis.endMs).toBeGreaterThan(NOW);
        });
    });

    describe('classifyTimelineWhen', () => {
        it('classifies past, now and future relative to now', () => {
            expect(
                classifyTimelineWhen(NOW - 7200000, NOW - 3600000, NOW)
            ).toBe('past');
            expect(classifyTimelineWhen(NOW - 60000, NOW + 60000, NOW)).toBe(
                'now'
            );
            expect(
                classifyTimelineWhen(NOW + 3600000, NOW + 7200000, NOW)
            ).toBe('future');
        });
    });

    describe('buildTimelineBlocks', () => {
        it('positions blocks by minute offset and drops invalid rows', () => {
            const programs = [
                program(localIso(2026, 6, 28, 11), localIso(2026, 6, 28, 13)),
                program('not-a-date', 'still-not'),
            ];
            const axis = buildTimelineAxis(programs, NOW);
            const blocks = buildTimelineBlocks(programs, axis, NOW);

            expect(blocks).toHaveLength(1);
            const block = blocks[0];
            expect(block.when).toBe('now');
            expect(block.durationMin).toBe(120);
            const expectedOffset =
                (block.startMs - axis.startMs) / TIMELINE_MINUTE_MS;
            expect(block.offsetMin).toBeCloseTo(expectedOffset, 5);
        });

        it('sorts blocks chronologically', () => {
            const programs = [
                program(
                    localIso(2026, 6, 28, 18),
                    localIso(2026, 6, 28, 19),
                    'late'
                ),
                program(
                    localIso(2026, 6, 28, 8),
                    localIso(2026, 6, 28, 9),
                    'early'
                ),
            ];
            const axis = buildTimelineAxis(programs, NOW);
            const blocks = buildTimelineBlocks(programs, axis, NOW);
            expect(blocks.map((b) => b.program.title)).toEqual([
                'early',
                'late',
            ]);
        });
    });

    describe('ticks and dividers', () => {
        it('emits a day divider per local midnight and skips midnight ticks', () => {
            const programs = [
                program(localIso(2026, 6, 28, 1), localIso(2026, 6, 28, 23)),
            ];
            const axis = buildTimelineAxis(programs, NOW);
            const dividers = buildTimelineDayDividers(axis);
            const ticks = buildTimelineTicks(axis);

            // single day window → exactly one divider (the day start)
            expect(dividers).toHaveLength(1);
            expect(new Date(dividers[0].dayMs).getHours()).toBe(0);
            // no tick lands on local midnight
            expect(
                ticks.every((t) => new Date(t.ms).getHours() % 2 === 0)
            ).toBe(true);
            expect(ticks.some((t) => new Date(t.ms).getHours() === 0)).toBe(
                false
            );
        });
    });

    describe('ticks on daylight-saving days', () => {
        // A DST day is 23 or 25 hours. `TZ` cannot be pinned per test in a
        // running Node process, so these are invariants that hold in every
        // zone. The ui-epg `test` target runs with `TZ=Europe/Berlin`
        // (project.json), where 2026-03-29 springs forward and 2026-10-25
        // falls back, so they exercise both clock changes on every run.
        it.each(['2026-03-29', '2026-10-25', '2026-06-28'])(
            'places every tick of %s on its wall-clock step inside the day',
            (dayKey) => {
                const [year, month, day] = dayKey.split('-').map(Number);
                const startMs = new Date(year, month - 1, day).getTime();
                const endMs = new Date(year, month - 1, day + 1).getTime();
                const axis = { startMs, endMs } as Parameters<
                    typeof buildTimelineTicks
                >[0];

                const ticks = buildTimelineTicks(axis);
                const wallMinutes = ticks.map(({ ms }) => {
                    const date = new Date(ms);
                    return date.getHours() * 60 + date.getMinutes();
                });

                expect(ticks.length).toBeGreaterThanOrEqual(10);
                expect(wallMinutes.every((minute) => minute % 120 === 0)).toBe(
                    true
                );
                expect(new Set(wallMinutes).size).toBe(ticks.length);
                ticks.forEach(({ ms }, index) => {
                    expect(ms).toBeGreaterThan(
                        index ? ticks[index - 1].ms : startMs
                    );
                    expect(ms).toBeLessThan(endMs);
                });
            }
        );
    });

    describe('date helpers', () => {
        it('reports whether a date key has programmes', () => {
            const programs = [
                program(localIso(2026, 6, 28, 10), localIso(2026, 6, 28, 11)),
            ];
            expect(hasProgramsForDateKey(programs, '2026-06-28')).toBe(true);
            expect(hasProgramsForDateKey(programs, '2026-06-29')).toBe(false);
        });

        it('counts a midnight-spanning programme for both days (overlap, not start-date)', () => {
            // 29 Jun 23:10 → 30 Jun 02:14: airing past midnight. A start-date
            // check would key it to the 29th only, so "today" (the 30th) wrongly
            // fell back to the empty-day state while it was on air.
            const programs = [
                program(
                    localIso(2026, 6, 29, 23, 10),
                    localIso(2026, 6, 30, 2, 14)
                ),
            ];
            expect(hasProgramsForDateKey(programs, '2026-06-29')).toBe(true);
            expect(hasProgramsForDateKey(programs, '2026-06-30')).toBe(true);
            expect(hasProgramsForDateKey(programs, '2026-06-28')).toBe(false);
            expect(hasProgramsForDateKey(programs, '2026-07-01')).toBe(false);
        });

        it('treats the day boundary as exclusive at the end', () => {
            // ends exactly at the 29th 00:00 → belongs to the 28th, not the 29th.
            const programs = [
                program(localIso(2026, 6, 28, 22), localIso(2026, 6, 29, 0)),
            ];
            expect(hasProgramsForDateKey(programs, '2026-06-28')).toBe(true);
            expect(hasProgramsForDateKey(programs, '2026-06-29')).toBe(false);
        });

        it('maps an axis offset back to a local day key', () => {
            const axis = buildTimelineAxis(
                [program(localIso(2026, 6, 28, 10), localIso(2026, 6, 28, 11))],
                NOW
            );
            const offsetForNoon =
                (12 * 60 * TIMELINE_MINUTE_MS) / TIMELINE_MINUTE_MS;
            expect(dayKeyAtOffset(axis, offsetForNoon)).toBe('2026-06-28');
        });

        it('finds the nearest day with programmes', () => {
            const programs = [
                program(localIso(2026, 6, 25, 10), localIso(2026, 6, 25, 11)),
                program(localIso(2026, 6, 30, 10), localIso(2026, 6, 30, 11)),
            ];
            // Jun 30 10:00 (~1d22h away) is closer to Jun 28 12:00 than Jun 25.
            expect(nearestDateKeyWithPrograms(programs, NOW)).toBe(
                '2026-06-30'
            );
        });

        it('keys, positions and picks days in display time when an offset is set', () => {
            // 29 Jun 23:10 → 23:50 raw; shifted by +60 it airs 30 Jun 00:10 → 00:50.
            const programs = [
                program(
                    localIso(2026, 6, 29, 23, 10),
                    localIso(2026, 6, 29, 23, 50),
                    'Late'
                ),
            ];
            expect(hasProgramsForDateKey(programs, '2026-06-29', 60)).toBe(
                false
            );
            expect(hasProgramsForDateKey(programs, '2026-06-30', 60)).toBe(
                true
            );
            expect(nearestDateKeyWithPrograms(programs, NOW, 60)).toBe(
                '2026-06-30'
            );

            const axis = buildTimelineAxis(programs, NOW, 60);
            const [block] = buildTimelineBlocks(programs, axis, NOW, 60);
            expect(block.startMs).toBe(
                Date.parse(localIso(2026, 6, 29, 23, 10)) + 60 * 60_000
            );
            // The block still carries the raw programme for catch-up.
            expect(block.program).toBe(programs[0]);
        });
    });

    describe('zoom presets', () => {
        it('maps every preset scale back to its own level', () => {
            for (const { level, scale } of TIMELINE_ZOOM_LEVELS) {
                expect(timelineZoomLevelForScale(scale)).toBe(level);
            }
        });

        it('classifies off-preset scales by band', () => {
            expect(timelineZoomLevelForScale(0.8)).toBe('day');
            expect(timelineZoomLevelForScale(1.29)).toBe('day');
            expect(timelineZoomLevelForScale(1.3)).toBe('hours');
            expect(timelineZoomLevelForScale(2.99)).toBe('hours');
            expect(timelineZoomLevelForScale(3)).toBe('detail');
            expect(timelineZoomLevelForScale(6)).toBe('detail');
        });

        it('cycles to the next preset and wraps from detail to day', () => {
            expect(nextTimelineZoomScale(1)).toBe(1.75);
            expect(nextTimelineZoomScale(1.75)).toBe(3.4);
            expect(nextTimelineZoomScale(3.4)).toBe(1);
            // an expanded group chip sits on the detail preset, so the cycle
            // continues from there instead of re-entering "detail"
            expect(nextTimelineZoomScale(TIMELINE_GROUP_EXPAND_ZOOM)).toBe(1);
            // wheel-tuned values snap to the band's successor
            expect(nextTimelineZoomScale(2.6)).toBe(3.4);
            expect(nextTimelineZoomScale(5)).toBe(1);
        });
    });

    describe('short-programme strategy', () => {
        it('classifies content tiers by rendered width', () => {
            expect(tierFor(200)).toBe('wide');
            expect(tierFor(90)).toBe('med');
            expect(tierFor(40)).toBe('narrow');
            expect(tierFor(12)).toBe('micro');
        });

        it('densifies tick spacing as the user zooms in', () => {
            expect(timelineTickStepForScale(1)).toBe(120);
            expect(timelineTickStepForScale(2.5)).toBe(60);
            expect(timelineTickStepForScale(4)).toBe(30);
            expect(timelineTickStepForScale(6)).toBe(15);
        });

        function blocksFor(
            durations: number[]
        ): ReturnType<typeof buildTimelineBlocks> {
            let startMin = 6 * 60; // 06:00
            const programs = durations.map((dur) => {
                const p = program(
                    localIso(
                        2026,
                        6,
                        28,
                        Math.floor(startMin / 60),
                        startMin % 60
                    ),
                    localIso(
                        2026,
                        6,
                        28,
                        Math.floor((startMin + dur) / 60),
                        (startMin + dur) % 60
                    )
                );
                startMin += dur;
                return p;
            });
            const axis = buildTimelineAxis(programs, NOW);
            return buildTimelineBlocks(programs, axis, NOW);
        }

        it('enforces a minimum width so short programmes stay clickable', () => {
            const blocks = blocksFor([5, 200]); // a 5-min sliver + a long block
            const items = buildTimelineRenderItems(blocks, 1, {
                nowMs: NOW,
            }) as TimelineRenderBlock[];
            // 5 min * scale 1 = 5px raw, floored to the min-width minus gap.
            expect(items[0].widthPx).toBeGreaterThanOrEqual(
                TIMELINE_MIN_BLOCK_WIDTH_PX - 8
            );
            expect(items[0].tier).toBe('narrow');
            // the long block (200px) keeps its full proportional content
            expect(items[1].tier).toBe('wide');
        });

        function expectNoOverlap(items: TimelineRenderBlock[]): void {
            for (let index = 1; index < items.length; index++) {
                const previous = items[index - 1];
                expect(items[index].leftPx).toBeGreaterThanOrEqual(
                    previous.leftPx + previous.widthPx
                );
            }
        }

        it('widens a short programme into a share of its neighbour, never over it', () => {
            // 60 + 5 + 120 minutes at 4px/min: the 20px sliver reaches the
            // minimum by taking 20px of the two-hour block's start.
            const blocks = blocksFor([60, 5, 120]);
            const items = buildTimelineRenderItems(blocks, 4, {
                nowMs: NOW,
            }) as TimelineRenderBlock[];
            expectNoOverlap(items);
            expect(items[1].leftPx).toBe(blocks[1].offsetMin * 4);
            expect(items[1].widthPx).toBe(
                TIMELINE_MIN_BLOCK_WIDTH_PX - TIMELINE_BLOCK_GAP_PX
            );
            // the long block gives up its start and keeps its end on the axis
            const last = items[2];
            const endPx = (blocks[2].offsetMin + blocks[2].durationMin) * 4;
            expect(last.leftPx).toBe(
                blocks[1].offsetMin * 4 + TIMELINE_MIN_BLOCK_WIDTH_PX
            );
            expect(last.leftPx + last.widthPx).toBe(
                endPx - TIMELINE_BLOCK_GAP_PX
            );
        });

        it('shrinks crowded shorts to markers so later programmes stay on time', () => {
            // Three 5-minute programmes in a row, then longer ones.
            const blocks = blocksFor([60, 5, 5, 5, 25, 50]);
            const items = buildTimelineRenderItems(blocks, 2, {
                nowMs: NOW,
            }) as TimelineRenderBlock[];
            expectNoOverlap(items);
            expect(items[1].tier).toBe('micro');
            expect(items[1].widthPx).toBe(TIMELINE_SQUEEZED_BLOCK_WIDTH_PX);
            items.forEach((item, index) => {
                const drift = item.leftPx - blocks[index].offsetMin * 2;
                expect(drift).toBeGreaterThanOrEqual(0);
                expect(drift).toBeLessThan(TIMELINE_MIN_BLOCK_WIDTH_PX / 2);
            });
            // the 50-minute programme keeps its title
            expect(items[5].tier).toBe('med');
        });

        it('stops a long run of shorts from delaying what follows', () => {
            // Twelve 5-minute programmes at the default scale, then an hour.
            const blocks = blocksFor([...Array(12).fill(5), 60]);
            const items = buildTimelineRenderItems(blocks, 1.75, {
                nowMs: NOW,
            }) as TimelineRenderBlock[];
            expectNoOverlap(items);
            items.forEach((item, index) => {
                const late = item.leftPx - blocks[index].offsetMin * 1.75;
                expect(late).toBeLessThanOrEqual(
                    TIMELINE_MIN_BLOCK_WIDTH_PX +
                        TIMELINE_SQUEEZED_BLOCK_WIDTH_PX +
                        TIMELINE_BLOCK_GAP_PX
                );
            });
            expect(items[12].tier).not.toBe('micro');
        });

        it('draws one lane when the listing carries two schedules', () => {
            const day = (hour: number, minute: number) =>
                localIso(2026, 6, 28, hour, minute);
            const programs = [
                program(day(6, 0), day(6, 30), 'A1'),
                program(day(6, 10), day(6, 40), 'B1'),
                program(day(6, 30), day(7, 0), 'A2'),
                program(day(6, 40), day(7, 10), 'B2'),
                program(day(7, 0), day(8, 0), 'A3'),
            ];
            const axis = buildTimelineAxis(programs, NOW);
            const blocks = buildTimelineBlocks(programs, axis, NOW);
            expect(blocks.map((block) => block.program.title)).toEqual([
                'A1',
                'A2',
                'A3',
            ]);
        });

        it('groups >=4 consecutive shorts when grouping is allowed', () => {
            const blocks = blocksFor([5, 5, 5, 5, 120]);
            const grouped = buildTimelineRenderItems(blocks, 1, {
                allowGroup: true,
                nowMs: NOW,
            });
            const group = grouped.find(
                (i): i is TimelineRenderGroup => i.kind === 'group'
            );
            expect(group).toBeDefined();
            expect(group?.count).toBe(4);
            // the long programme stays an individual block
            expect(grouped.filter((i) => i.kind === 'block')).toHaveLength(1);
        });

        it('keeps the on-air programme out of a short-run group chip', () => {
            // Four past 5-min shorts then the on-air short. The old behaviour
            // folded all five into one chip and lost the `when: 'now'` highlight.
            const mk = (
                sh: number,
                sm: number,
                eh: number,
                em: number
            ): ReturnType<typeof program> =>
                program(
                    localIso(2026, 6, 28, sh, sm),
                    localIso(2026, 6, 28, eh, em)
                );
            const programs = [
                mk(11, 38, 11, 43),
                mk(11, 43, 11, 48),
                mk(11, 48, 11, 53),
                mk(11, 53, 11, 58),
                mk(11, 58, 12, 3), // on air — NOW is 12:00
            ];
            const axis = buildTimelineAxis(programs, NOW);
            const blocks = buildTimelineBlocks(programs, axis, NOW);
            const items = buildTimelineRenderItems(blocks, 1, {
                allowGroup: true,
                nowMs: NOW,
            });

            const group = items.find(
                (i): i is TimelineRenderGroup => i.kind === 'group'
            );
            expect(group?.count).toBe(4); // the four past shorts still group
            const nowBlock = items.find(
                (i): i is TimelineRenderBlock =>
                    i.kind === 'block' && i.block.when === 'now'
            );
            expect(nowBlock).toBeDefined(); // on-air short stays a standalone block
        });

        it('does not group when grouping is disallowed (zoomed in)', () => {
            const blocks = blocksFor([5, 5, 5, 5, 120]);
            const items = buildTimelineRenderItems(blocks, 4, {
                allowGroup: false,
                nowMs: NOW,
            });
            expect(items.every((i) => i.kind === 'block')).toBe(true);
            expect(items).toHaveLength(5);
        });

        it('flags catch-up only for past blocks inside the archive window', () => {
            const blocks = blocksFor([120]).map((b) => ({
                ...b,
                when: 'past' as const,
            }));
            const withArchive = buildTimelineRenderItems(blocks, 1, {
                nowMs: NOW,
                archivePlaybackAvailable: true,
                archiveWindowStartMs: Number.NEGATIVE_INFINITY,
            }) as TimelineRenderBlock[];
            expect(withArchive[0].canCatchUp).toBe(true);

            const noArchive = buildTimelineRenderItems(blocks, 1, {
                nowMs: NOW,
                archivePlaybackAvailable: false,
            }) as TimelineRenderBlock[];
            expect(noArchive[0].canCatchUp).toBe(false);
        });
    });
});
