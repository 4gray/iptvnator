import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { RecordingsService } from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { EpgTimelineComponent } from './epg-timeline.component';
import { TIMELINE_MINUTE_MS, TimelineBlock } from './epg-timeline.utils';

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

/** Local yyyy-MM-dd day-key for a programme start (matches the component). */
function localDateKey(iso: string): string {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

describe('EpgTimelineComponent', () => {
    let fixture: ComponentFixture<EpgTimelineComponent>;
    let component: EpgTimelineComponent;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [EpgTimelineComponent],
            providers: [
                {
                    provide: MatDialog,
                    useValue: {
                        open: () => ({ afterClosed: () => of(undefined) }),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new BehaviorSubject(null),
                        onTranslationChange: new BehaviorSubject(null),
                        onDefaultLangChange: new BehaviorSubject(null),
                        get: (key: string) => of(key),
                    },
                },
            ],
        });

        fixture = TestBed.createComponent(EpgTimelineComponent);
        component = fixture.componentInstance;
    });

    function setInputs(inputs: Record<string, unknown>): void {
        for (const [key, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(key, value);
        }
    }

    it('renders the ribbon when programmes exist for the current day', () => {
        // start at "now" (offset 0) so the date-key is always today, even when
        // the suite runs just after local midnight.
        setInputs({ programs: [programAt(0, 120, 'Now')] });
        expect(component.renderState()).toBe('ribbon');
        expect(component.emptyStateReason()).toBe('none');
    });

    it('shows the loading state regardless of programmes', () => {
        setInputs({ programs: [programAt(0, 60)], loading: true });
        expect(component.renderState()).toBe('loading');
    });

    it('falls back to channel-unmapped when there are no programmes', () => {
        setInputs({ programs: [] });
        expect(component.renderState()).toBe('channel-unmapped');
        expect(component.emptyStateReason()).toBe('channel-unmapped');
    });

    it('honours an explicit empty reason from the host', () => {
        setInputs({ programs: [], emptyReason: 'provider-no-epg' });
        expect(component.renderState()).toBe('provider-no-epg');
    });

    it('reports empty-day when programmes exist but not for the viewed day', () => {
        // A programme three days from now: today has nothing.
        setInputs({ programs: [programAt(3 * 1440, 60)] });
        expect(component.renderState()).toBe('empty-day');
    });

    it('honours a controlled non-today selectedDate instead of resetting to today', () => {
        // Data three days out (today empty). Without honouring the controlled
        // input the panel would show empty-day for today; with it, the ribbon
        // renders on the host-selected day.
        const future = programAt(3 * 1440, 60);
        setInputs({
            programs: [future],
            selectedDate: localDateKey(future.start),
        });
        expect(component.renderState()).toBe('ribbon');
    });

    it('follows a programmatic selectedDate change from the host', () => {
        const future = programAt(3 * 1440, 60);
        setInputs({ programs: [future] });
        expect(component.renderState()).toBe('empty-day'); // viewing today
        setInputs({ selectedDate: localDateKey(future.start) });
        expect(component.renderState()).toBe('ribbon'); // followed the host
    });

    it('shows the ribbon controls (Now + zoom) only while a ribbon renders', () => {
        setInputs({ programs: [programAt(0, 120, 'Now')] });
        expect(component.showRibbonControls()).toBe(true);

        setInputs({ programs: [programAt(3 * 1440, 60)] }); // empty-day
        expect(component.showRibbonControls()).toBe(false);

        setInputs({ programs: [] }); // channel-unmapped
        expect(component.showRibbonControls()).toBe(false);

        setInputs({ programs: [programAt(0, 120)], loading: true });
        expect(component.showRibbonControls()).toBe(false);
    });

    it('shows the date stepper for ribbon + empty-day, hides it with no EPG anywhere', () => {
        setInputs({ programs: [programAt(0, 120)] });
        expect(component.showDateStepper()).toBe(true); // ribbon

        setInputs({ programs: [programAt(3 * 1440, 60)] });
        expect(component.renderState()).toBe('empty-day');
        expect(component.showDateStepper()).toBe(true);

        setInputs({ programs: [] });
        expect(component.renderState()).toBe('channel-unmapped');
        expect(component.showDateStepper()).toBe(false);

        setInputs({ programs: [], emptyReason: 'provider-no-epg' });
        expect(component.showDateStepper()).toBe(false);
    });

    it('only offers catch-up on past blocks when archive is available', () => {
        setInputs({
            programs: [programAt(-180, 60, 'Earlier')],
            archivePlaybackAvailable: true,
            archiveDownloadAvailable: true,
            archiveDays: 7,
        });
        const past = component.blocks().find((b) => b.when === 'past');
        expect(past).toBeDefined();
        expect(component.canCatchUp(past as TimelineBlock)).toBe(true);

        setInputs({ archivePlaybackAvailable: false });
        expect(component.canCatchUp(past as TimelineBlock)).toBe(false);
    });

    it('emits a timeshift activation when a catch-up block is clicked', () => {
        setInputs({
            programs: [programAt(-180, 60, 'Earlier')],
            archivePlaybackAvailable: true,
            archiveDownloadAvailable: true,
            archiveDays: 7,
        });
        const past = component.blocks().find((b) => b.when === 'past');
        expect(past).toBeDefined();
        const events: string[] = [];
        component.programActivated.subscribe((e) => events.push(e.type));

        component.onBlockClick(past as TimelineBlock);
        expect(events).toEqual(['timeshift']);
    });

    it('emits returnToLive when the on-now block is clicked', () => {
        setInputs({ programs: [programAt(-30, 60, 'Live')] });
        const now = component.blocks().find((b) => b.when === 'now');
        expect(now).toBeDefined();
        let returned = false;
        component.returnToLive.subscribe(() => (returned = true));

        component.onBlockClick(now as TimelineBlock);
        expect(returned).toBe(true);
    });

    it.each(['copy-catchup-url', 'download-catchup'])(
        'forwards %s separately from playback and keeps selection',
        (action) => {
            const past = programAt(-180, 60, 'Earlier');
            setInputs({
                programs: [past],
                selectedDate: localDateKey(past.start),
                archivePlaybackAvailable: true,
                archiveDownloadAvailable: true,
                archiveDays: 7,
            });
            jest.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({
                afterClosed: () => of(action),
            } as never);
            const events: string[] = [];
            component.programActivated.subscribe((event) =>
                events.push(event.type)
            );
            const selection = component.selectedKey();
            component.openDetails(
                component
                    .blocks()
                    .find((block) => block.when === 'past') as TimelineBlock
            );
            expect(events).toEqual([action]);
            expect(component.selectedKey()).toBe(selection);
        }
    );

    it.each(['copy-catchup-url', 'download-catchup'])(
        'does not dispatch %s from the previous channel dialog',
        (action) => {
            const past = programAt(-180, 60, 'Earlier');
            setInputs({
                programs: [past],
                selectedDate: localDateKey(past.start),
                archivePlaybackAvailable: true,
                archiveDownloadAvailable: true,
                archiveDays: 7,
                archiveContextKey: 'source:channel-a',
            });
            const result = new BehaviorSubject<string | undefined>(undefined);
            jest.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({
                afterClosed: () => result,
            } as never);
            const events: string[] = [];
            component.programActivated.subscribe((event) =>
                events.push(event.type)
            );
            component.openDetails(
                component
                    .blocks()
                    .find((block) => block.when === 'past') as TimelineBlock
            );
            setInputs({ archiveContextKey: 'source:channel-b' });
            result.next(action);
            expect(events).toEqual([]);
        }
    );

    it('never dispatches a download for the current programme', () => {
        setInputs({
            programs: [programAt(-10, 60, 'Current')],
            archivePlaybackAvailable: true,
            archiveDownloadAvailable: true,
            archiveDays: 7,
        });
        jest.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({
            afterClosed: () => of('download-catchup'),
        } as never);
        const events = jest.fn();
        component.programActivated.subscribe(events);
        component.openDetails(
            component
                .blocks()
                .find((block) => block.when === 'now') as TimelineBlock
        );
        expect(events).not.toHaveBeenCalled();
    });

    it('emits the centred day when stepping forward', () => {
        setInputs({ programs: [programAt(-30, 60)] });
        const emitted: string[] = [];
        component.selectedDateChange.subscribe((d) => emitted.push(d));

        component.stepDay('next');
        expect(emitted).toHaveLength(1);
        expect(emitted[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('toggles the collapsed state through the output', () => {
        setInputs({ collapsed: false });
        const emitted: boolean[] = [];
        component.collapsedChange.subscribe((v) => emitted.push(v));

        component.toggleCollapsed();
        expect(emitted).toEqual([true]);
    });

    it('derives a live progress percentage from the summary', () => {
        const start = new Date(Date.now() - 30 * 60_000).toISOString();
        const stop = new Date(Date.now() + 30 * 60_000).toISOString();
        setInputs({ collapsed: true, summary: { title: 'Now', start, stop } });

        expect(component.hasSummary()).toBe(true);
        expect(component.progress()).toBeGreaterThan(40);
        expect(component.progress()).toBeLessThan(60);
        expect(component.minutesLeft()).toBeGreaterThan(0);
    });

    it('clamps the zoom and rescales render items', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        const before = component.renderItems().length;

        component.onZoom(99);
        expect(component.scale()).toBe(component.zoomMax);
        component.onZoom(0);
        expect(component.scale()).toBe(component.zoomMin);
        // render items still produced after zooming
        expect(component.renderItems().length).toBe(before);
    });

    it('cycles the zoom button through day → hours → detail → day', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        expect(component.zoomLevel()).toBe('hours'); // default scale

        component.cycleZoom();
        expect(component.zoomLevel()).toBe('detail');
        expect(component.zoomIcon()).toBe('zoom_in');

        component.cycleZoom();
        expect(component.zoomLevel()).toBe('day');
        expect(component.zoomIcon()).toBe('zoom_out');

        component.cycleZoom();
        expect(component.zoomLevel()).toBe('hours');
        expect(component.zoomLabelKey()).toBe('EPG.TIMELINE.ZOOM_HOURS');
    });

    it('snaps a wheel-tuned scale to the next preset band when cycling', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        component.onZoom(2.6); // still "hours" band, but off-preset
        expect(component.zoomLevel()).toBe('hours');
        component.cycleZoom();
        expect(component.zoomLevel()).toBe('detail');
        expect(component.scale()).toBe(3.4);
    });

    function wheel(init: WheelEventInit): WheelEvent {
        return new WheelEvent('wheel', { cancelable: true, ...init });
    }

    it('zooms the ribbon with Ctrl/⌘ + wheel and blocks page zoom', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        const before = component.scale();

        const zoomIn = wheel({ deltaY: -100, ctrlKey: true });
        component.onRibbonWheel(zoomIn);
        expect(zoomIn.defaultPrevented).toBe(true);
        expect(component.scale()).toBeGreaterThan(before);

        const zoomOut = wheel({ deltaY: 300, metaKey: true });
        component.onRibbonWheel(zoomOut);
        expect(component.scale()).toBeLessThan(before);
        expect(component.scale()).toBeGreaterThanOrEqual(component.zoomMin);
    });

    it('leaves a plain wheel to native scrolling', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        const before = component.scale();
        const plain = wheel({ deltaY: -100 });
        component.onRibbonWheel(plain);
        expect(plain.defaultPrevented).toBe(false);
        expect(component.scale()).toBe(before);
    });

    it('expands a group chip by zooming in', () => {
        setInputs({ programs: [programAt(-60, 120, 'Wide')] });
        component.onGroupExpand({
            kind: 'group',
            key: 'g',
            leftPx: 0,
            widthPx: 40,
            count: 4,
            startMs: Date.now() - 60 * 60_000,
            stopMs: Date.now(),
        });
        expect(component.scale()).toBeGreaterThan(3);
    });

    it('shows a Guide button only when the host offers a guide and emits openGuide', () => {
        setInputs({ programs: [programAt(0, 120, 'Now')] });
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.epg-timeline__guide')
        ).toBeNull();

        const openGuide = jest.fn();
        component.openGuide.subscribe(openGuide);
        setInputs({ guideAvailable: true });
        fixture.detectChanges();
        const button = fixture.nativeElement.querySelector(
            '.epg-timeline__guide'
        ) as HTMLButtonElement;
        expect(button).not.toBeNull();
        button.click();
        expect(openGuide).toHaveBeenCalledTimes(1);
    });

    it('emits schedule-dvr / cancel-dvr and guards against channel switches', () => {
        const nowProg = programAt(-10, 60, 'On Air');
        const futureProg = programAt(60, 60, 'Next Up');
        const result = new Subject<string | undefined>();
        const openSpy = jest
            .spyOn(TestBed.inject(MatDialog), 'open')
            .mockReturnValue({ afterClosed: () => result } as never);
        setInputs({
            programs: [nowProg, futureProg],
            dvrAvailable: true,
            archiveContextKey: 'xtream:pl-1:10',
        });
        const events: Array<{ type: string; recordingId?: number }> = [];
        component.programActivated.subscribe((event) =>
            events.push({ type: event.type, recordingId: event.recordingId })
        );

        const futureBlock = component
            .blocks()
            .find((b) => b.when === 'future') as TimelineBlock;
        component.openDetails(futureBlock);

        expect(openSpy).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                data: expect.objectContaining({
                    dvrScheduleAvailable: true,
                    dvrScheduledRecordingId: null,
                }),
            })
        );
        result.next('schedule-dvr');
        expect(events).toEqual([{ type: 'schedule-dvr', recordingId: undefined }]);

        // Stale dialog after channel switch must not emit DVR actions
        const secondResult = new Subject<string | undefined>();
        openSpy.mockReturnValueOnce({ afterClosed: () => secondResult } as never);
        component.openDetails(futureBlock);
        setInputs({ archiveContextKey: 'xtream:pl-1:20' });
        secondResult.next('schedule-dvr');
        expect(events).toHaveLength(1);
    });
});

describe('EpgTimelineComponent DVR matching with offset', () => {
    it('matches scheduled recordings when offsetMinutes !== 0 and emits cancel-dvr', () => {
        const future = programAt(60, 60, 'Offset Show');
        const shiftedStartIso = new Date(
            Date.parse(future.start) + 60 * 60_000
        ).toISOString();
        const recordings = signal([
            {
                id: 77,
                status: 'scheduled' as const,
                filePath: '',
                channelName: 'News HD',
                playlistId: 'pl-1',
                epgChannelId: 'news.hd',
                scheduledStart: shiftedStartIso,
                programStart: future.start,
                startedAt: shiftedStartIso,
                fileAvailability: 'missing' as const,
            },
        ]);
        const open = jest.fn(() => ({ afterClosed: () => of('cancel-dvr') }));
        TestBed.configureTestingModule({
            imports: [EpgTimelineComponent],
            providers: [
                { provide: MatDialog, useValue: { open } },
                {
                    provide: RecordingsService,
                    useValue: {
                        recordings,
                        scheduledRecordings: () => recordings(),
                        activeRecordings: () => [],
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new BehaviorSubject(null),
                        onTranslationChange: new BehaviorSubject(null),
                        onDefaultLangChange: new BehaviorSubject(null),
                        get: (key: string) => of(key),
                    },
                },
            ],
        });

        const fixture = TestBed.createComponent(EpgTimelineComponent);
        const component = fixture.componentInstance;
        fixture.componentRef.setInput('programs', [
            future,
            programAt(120, 60, 'Later Show'),
        ]);
        fixture.componentRef.setInput(
            'selectedDate',
            localDateKey(shiftedStartIso)
        );
        fixture.componentRef.setInput('offsetMinutes', 60);
        fixture.componentRef.setInput('channelName', 'News HD');
        fixture.componentRef.setInput('dvrAvailable', true);
        fixture.componentRef.setInput('dvrContext', {
            playlistId: 'pl-1',
            epgChannelId: 'news.hd',
            channelName: 'News HD',
        });
        fixture.detectChanges();

        const badges = fixture.nativeElement.querySelectorAll(
            '.epg-timeline__dvr-badge'
        );
        expect(badges).toHaveLength(1);

        const events: unknown[] = [];
        component.programActivated.subscribe((e) => events.push(e));
        const matchedBlock = component
            .blocks()
            .find((b) => b.program.title === 'Offset Show') as TimelineBlock;
        component.openDetails(matchedBlock);

        expect(open).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                data: expect.objectContaining({
                    dvrScheduleAvailable: true,
                    dvrScheduledRecordingId: 77,
                }),
            })
        );
        expect(events).toEqual([
            {
                program: future,
                type: 'cancel-dvr',
                recordingId: 77,
            },
        ]);
    });
});

describe('EpgTimelineComponent toolbar action slot', () => {
    @Component({
        imports: [EpgTimelineComponent],
        template: `
            <app-epg-timeline [programs]="[]" [collapsed]="collapsed()">
                <button
                    epgToolbarAction
                    type="button"
                    data-testid="host-action"
                >
                    Host action
                </button>
            </app-epg-timeline>
        `,
    })
    class HostComponent {
        readonly collapsed = signal(false);
    }

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [HostComponent],
            providers: [
                {
                    provide: MatDialog,
                    useValue: {
                        open: () => ({ afterClosed: () => of(undefined) }),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new BehaviorSubject(null),
                        onTranslationChange: new BehaviorSubject(null),
                        onDefaultLangChange: new BehaviorSubject(null),
                        get: (key: string) => of(key),
                    },
                },
            ],
        });
    });

    it('projects [epgToolbarAction] into the toolbar in both panel states', () => {
        const fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();

        const inToolbar = () =>
            fixture.nativeElement.querySelector(
                '.epg-timeline__toolbar [data-testid="host-action"]'
            );
        expect(inToolbar()).not.toBeNull();

        fixture.componentInstance.collapsed.set(true);
        fixture.detectChanges();
        expect(inToolbar()).not.toBeNull();
    });
});

describe('EpgTimelineComponent across midnight', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it('synchronizes the cached clock before focusing a new channel after midnight', () => {
        jest.useFakeTimers({
            now: new Date(2026, 5, 28, 23, 59, 50).getTime(),
        });
        TestBed.configureTestingModule({
            imports: [EpgTimelineComponent],
            providers: [
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        get: (key: string) => of(key),
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(EpgTimelineComponent);
        fixture.componentRef.setInput('programs', [
            programAt(-20, 60, 'Channel before midnight'),
        ]);
        fixture.detectChanges();
        const timeline = fixture.componentInstance;
        const staleClock = timeline.nowMs();

        // setSystemTime changes the wall clock without running the 30-second
        // timer: selecting another channel must not use yesterday's cache.
        jest.setSystemTime(new Date(2026, 5, 29, 0, 0, 5).getTime());
        expect(timeline.nowMs()).toBe(staleClock);
        fixture.componentRef.setInput('programs', [
            programAt(-20, 60, 'Another live channel'),
        ]);
        fixture.detectChanges();

        expect(timeline.nowMs()).toBe(Date.now());
        expect(timeline.viewDayKey()).toBe('2026-06-29');
        expect(timeline.isViewToday()).toBe(true);
    });
    it('recovers the live ribbon on a new-day channel even when no scroller exists', () => {
        jest.useFakeTimers({
            now: new Date(2026, 5, 28, 23, 59, 50).getTime(),
        });
        TestBed.configureTestingModule({
            imports: [EpgTimelineComponent],
            providers: [
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        get: (key: string) => of(key),
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(EpgTimelineComponent);
        fixture.componentRef.setInput('programs', [
            programAt(-20, 60, 'Previous-day channel'),
        ]);
        fixture.detectChanges();
        const timeline = fixture.componentInstance;
        expect(timeline.viewDayKey()).toBe('2026-06-28');
        expect(timeline.renderState()).toBe('ribbon');

        jest.setSystemTime(new Date(2026, 5, 29, 0, 0, 5).getTime());
        expect(timeline.nowMs()).not.toBe(Date.now());
        fixture.componentRef.setInput('programs', [
            programAt(0, 60, 'New-day channel'),
        ]);
        fixture.detectChanges();
        fixture.detectChanges();

        expect(timeline.nowMs()).toBe(Date.now());
        expect(timeline.viewDayKey()).toBe('2026-06-29');
        expect(timeline.renderState()).toBe('ribbon');
        expect(
            fixture.nativeElement.querySelector('.epg-timeline__ribbon')
        ).not.toBeNull();
    });

    it('uses a fresh clock for the explicit Now button just after midnight', () => {
        jest.useFakeTimers({
            now: new Date(2026, 5, 28, 23, 59, 50).getTime(),
        });
        TestBed.configureTestingModule({
            imports: [EpgTimelineComponent],
            providers: [
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        get: (key: string) => of(key),
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(EpgTimelineComponent);
        fixture.componentRef.setInput('programs', [
            programAt(-20, 60, 'Live across midnight'),
        ]);
        fixture.detectChanges();
        const timeline = fixture.componentInstance;
        const ribbon = fixture.nativeElement.querySelector(
            '.epg-timeline__ribbon'
        ) as HTMLElement;
        expect(ribbon).not.toBeNull();
        Object.defineProperty(ribbon, 'clientWidth', { value: 500 });
        const scrollTo = jest.fn();
        Object.defineProperty(ribbon, 'scrollTo', { value: scrollTo });
        jest.advanceTimersByTime(40);
        scrollTo.mockClear();
        ribbon.scrollLeft = 900;

        jest.setSystemTime(new Date(2026, 5, 29, 0, 0, 5).getTime());
        expect(timeline.nowMs()).not.toBe(Date.now());
        timeline.jumpToNow();

        expect(timeline.nowMs()).toBe(Date.now());
        expect(timeline.viewDayKey()).toBe('2026-06-29');
        const live = timeline.blocks().find((block) => block.when === 'now');
        expect(live).toBeDefined();
        const midpoint =
            ((live as TimelineBlock).startMs +
                (live as TimelineBlock).stopMs) /
            2;
        const expectedLeft = Math.max(
            0,
            ((midpoint - timeline.axis().startMs) / TIMELINE_MINUTE_MS) *
                timeline.scale() -
                ribbon.clientWidth / 2
        );
        jest.advanceTimersByTime(40);
        expect(scrollTo).toHaveBeenCalledWith({
            left: expectedLeft,
            behavior: 'smooth',
        });
    });
    it('moves and recentres the ribbon when the clock crosses midnight', () => {
        jest.useFakeTimers({
            now: new Date(2026, 5, 28, 23, 59, 45).getTime(),
        });
        TestBed.configureTestingModule({
            imports: [EpgTimelineComponent],
            providers: [
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        get: (key: string) => of(key),
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(EpgTimelineComponent);
        fixture.componentRef.setInput('programs', [
            programAt(-60, 90, 'Before midnight'),
            programAt(30, 60, 'After midnight'),
        ]);
        const emitted: string[] = [];
        fixture.componentInstance.selectedDateChange.subscribe((key) =>
            emitted.push(key)
        );
        fixture.detectChanges();
        const timeline = fixture.componentInstance;
        expect(timeline.isViewToday()).toBe(true);
        const ribbon = fixture.nativeElement.querySelector(
            '.epg-timeline__ribbon'
        ) as HTMLElement;
        const scrollTo = jest.fn(({ left }: ScrollToOptions) => {
            ribbon.scrollLeft = left ?? 0;
            ribbon.dispatchEvent(new Event('scroll'));
        });
        Object.defineProperty(ribbon, 'clientWidth', { value: 500 });
        Object.defineProperty(ribbon, 'scrollTo', { value: scrollTo });
        jest.advanceTimersByTime(40);
        scrollTo.mockClear();

        jest.advanceTimersByTime(30_000);
        fixture.detectChanges();

        jest.advanceTimersByTime(40);

        expect(scrollTo).toHaveBeenCalledWith({
            left:
                ((timeline.nowMs() - timeline.axis().startMs) /
                    TIMELINE_MINUTE_MS) *
                    timeline.scale() -
                ribbon.clientWidth / 2,
            behavior: 'auto',
        });
        expect(emitted).toEqual(['2026-06-29']);
        expect(timeline.viewDayKey()).toBe('2026-06-29');
        expect(timeline.isViewToday()).toBe(true);
    });
});
