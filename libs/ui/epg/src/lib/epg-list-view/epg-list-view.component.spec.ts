import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { RecordingsService } from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { EpgListViewComponent } from './epg-list-view.component';
import { EpgListRow } from './epg-list-view.utils';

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

function localDateKey(iso: string): string {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

describe('EpgListViewComponent', () => {
    let fixture: ComponentFixture<EpgListViewComponent>;
    let component: EpgListViewComponent;
    let dialogResult: BehaviorSubject<
        | 'live'
        | 'timeshift'
        | 'copy-catchup-url'
        | 'schedule-dvr'
        | 'cancel-dvr'
        | undefined
    >;

    beforeEach(() => {
        dialogResult = new BehaviorSubject<
            | 'live'
            | 'timeshift'
            | 'copy-catchup-url'
            | 'schedule-dvr'
            | 'cancel-dvr'
            | undefined
        >(undefined);
        TestBed.configureTestingModule({
            imports: [EpgListViewComponent],
            providers: [
                {
                    provide: MatDialog,
                    useValue: {
                        open: () => ({ afterClosed: () => dialogResult }),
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

        fixture = TestBed.createComponent(EpgListViewComponent);
        component = fixture.componentInstance;
    });

    function setInputs(inputs: Record<string, unknown>): void {
        for (const [key, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(key, value);
        }
    }

    function rowWhen(when: EpgListRow['when']): EpgListRow {
        const row = component.rows().find((r) => r.when === when);
        expect(row).toBeDefined();
        return row as EpgListRow;
    }

    it('renders the list when programmes exist for the current day', () => {
        setInputs({ programs: [programAt(0, 120, 'Now')] });
        expect(component.renderState()).toBe('list');
        expect(component.emptyStateReason()).toBe('none');
    });

    it('shows the loading state regardless of programmes', () => {
        setInputs({ programs: [programAt(0, 60)], loading: true });
        expect(component.renderState()).toBe('loading');
    });

    it('falls back to channel-unmapped when there are no programmes', () => {
        setInputs({ programs: [] });
        expect(component.renderState()).toBe('channel-unmapped');
    });

    it('honours an explicit empty reason from the host', () => {
        setInputs({ programs: [], emptyReason: 'provider-no-epg' });
        expect(component.renderState()).toBe('provider-no-epg');
    });

    it('reports empty-day when programmes exist but not for the viewed day', () => {
        setInputs({ programs: [programAt(3 * 1440, 60)] });
        expect(component.renderState()).toBe('empty-day');
    });

    it('honours a controlled non-today selectedDate', () => {
        const future = programAt(3 * 1440, 60);
        setInputs({
            programs: [future],
            selectedDate: localDateKey(future.start),
        });
        expect(component.renderState()).toBe('list');
    });

    it('follows a programmatic selectedDate change from the host', () => {
        const future = programAt(3 * 1440, 60);
        setInputs({ programs: [future] });
        expect(component.renderState()).toBe('empty-day');
        setInputs({ selectedDate: localDateKey(future.start) });
        expect(component.renderState()).toBe('list');
    });

    it('shows the date stepper for list + empty-day, hides it with no EPG anywhere', () => {
        setInputs({ programs: [programAt(0, 120)] });
        expect(component.showDateStepper()).toBe(true);

        setInputs({ programs: [programAt(3 * 1440, 60)] });
        expect(component.renderState()).toBe('empty-day');
        expect(component.showDateStepper()).toBe(true);

        setInputs({ programs: [] });
        expect(component.showDateStepper()).toBe(false);

        setInputs({ programs: [], emptyReason: 'provider-no-epg' });
        expect(component.showDateStepper()).toBe(false);
    });

    it('shows the Now jump only off-today or while watching archive', () => {
        setInputs({ programs: [programAt(0, 120)], isLivePlayback: true });
        expect(component.showJump()).toBe(false); // today + live

        setInputs({ isLivePlayback: false });
        expect(component.showJump()).toBe(true); // watching archive
    });

    it('emits returnToLive when the on-now row is activated', () => {
        setInputs({ programs: [programAt(-30, 60, 'Live')] });
        let returned = false;
        component.returnToLive.subscribe(() => (returned = true));

        component.onRowActivate(rowWhen('now'));
        expect(returned).toBe(true);
    });

    it('emits a timeshift activation when a catch-up row is activated', () => {
        // Anchor the viewed day to the fixture's own day: a "3 hours ago"
        // programme belongs to *yesterday* when the suite runs 00:00–02:00
        // local, and today's row filter would drop it (midnight flakiness).
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: true,
            archiveDays: 7,
        });
        const events: string[] = [];
        component.programActivated.subscribe((e) => events.push(e.type));

        component.onRowActivate(rowWhen('past'));
        expect(events).toEqual(['timeshift']);
    });

    it('does not activate a past row when catch-up is unavailable', () => {
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: false,
        });
        const events: string[] = [];
        component.programActivated.subscribe((e) => events.push(e.type));
        let returned = false;
        component.returnToLive.subscribe(() => (returned = true));

        component.onRowActivate(rowWhen('past'));
        expect(events).toEqual([]);
        expect(returned).toBe(false);
    });

    it('emits timeshift from the explicit Watch affordance', () => {
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: true,
            archiveDays: 7,
        });
        const events: string[] = [];
        component.programActivated.subscribe((e) => events.push(e.type));

        component.onWatch(rowWhen('past'));
        expect(events).toEqual(['timeshift']);
    });

    it('opens details and reacts to a timeshift dialog result', () => {
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: true,
            archiveDays: 7,
        });
        dialogResult.next('timeshift');
        const events: string[] = [];
        component.programActivated.subscribe((e) => events.push(e.type));

        component.openDetails(rowWhen('past'));
        expect(events).toEqual(['timeshift']);
    });

    it('copies an archive URL without selecting or activating playback', () => {
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: true,
            archiveDays: 7,
        });
        dialogResult.next('copy-catchup-url');
        const events: string[] = [];
        component.programActivated.subscribe((event) =>
            events.push(event.type)
        );
        const selection = component.selectedKey();
        component.openDetails(rowWhen('past'));
        expect(events).toEqual(['copy-catchup-url']);
        expect(component.selectedKey()).toBe(selection);
    });

    it('does not copy a programme from a dialog belonging to the previous channel', () => {
        const past = programAt(-180, 60, 'Earlier');
        setInputs({
            programs: [past],
            selectedDate: localDateKey(past.start),
            archivePlaybackAvailable: true,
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
        component.openDetails(rowWhen('past'));
        setInputs({ archiveContextKey: 'source:channel-b' });
        result.next('copy-catchup-url');
        expect(events).toEqual([]);
    });

    it('emits the day when stepping forward', () => {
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

    it('derives a live progress percentage from the summary when collapsed', () => {
        const start = new Date(Date.now() - 30 * 60_000).toISOString();
        const stop = new Date(Date.now() + 30 * 60_000).toISOString();
        setInputs({ collapsed: true, summary: { title: 'Now', start, stop } });

        expect(component.hasSummary()).toBe(true);
        expect(component.progress()).toBeGreaterThan(40);
        expect(component.progress()).toBeLessThan(60);
        expect(component.minutesLeft()).toBeGreaterThan(0);
    });

    it('offers the Guide action only when the host can open the guide, like the timeline', () => {
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.g-guide')).toBeNull();

        fixture.componentRef.setInput('guideAvailable', true);
        fixture.detectChanges();
        const openGuide = jest.fn();
        component.openGuide.subscribe(openGuide);
        const button = fixture.nativeElement.querySelector(
            '.g-guide'
        ) as HTMLButtonElement | null;
        expect(button).not.toBeNull();
        button?.click();
        expect(openGuide).toHaveBeenCalledTimes(1);

        // The collapsed toolbar row only carries the inline summary.
        fixture.componentRef.setInput('collapsed', true);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.g-guide')).toBeNull();
    });

    it('emits schedule-dvr and guards against stale channel dialogs', () => {
        const future = programAt(60, 60, 'Later');
        setInputs({
            programs: [future],
            selectedDate: localDateKey(future.start),
            dvrAvailable: true,
            archiveContextKey: 'm3u:pl-1:0',
        });
        const result = new Subject<string | undefined>();
        const openSpy = jest
            .spyOn(TestBed.inject(MatDialog), 'open')
            .mockReturnValue({ afterClosed: () => result } as never);
        const events: string[] = [];
        component.programActivated.subscribe((event) =>
            events.push(event.type)
        );

        component.openDetails(rowWhen('future'));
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
        expect(events).toEqual(['schedule-dvr']);

        const staleResult = new Subject<string | undefined>();
        openSpy.mockReturnValueOnce({ afterClosed: () => staleResult } as never);
        component.openDetails(rowWhen('future'));
        setInputs({ archiveContextKey: 'm3u:pl-1:1' });
        staleResult.next('schedule-dvr');
        expect(events).toEqual(['schedule-dvr']);
    });
});

describe('EpgListViewComponent DVR matching with offset', () => {
    it('shows the DVR badge for offset-matched scheduled rows and emits cancel-dvr', () => {
        const future = programAt(60, 60, 'Offset Show');
        const shiftedStartIso = new Date(
            Date.parse(future.start) + 60 * 60_000
        ).toISOString();
        const recordings = signal([
            {
                id: 91,
                status: 'scheduled' as const,
                filePath: '',
                channelName: 'Sports One',
                playlistId: 'pl-2',
                epgChannelId: 'sports.one',
                scheduledStart: shiftedStartIso,
                programStart: future.start,
                startedAt: shiftedStartIso,
                fileAvailability: 'missing' as const,
            },
        ]);
        const open = jest.fn(() => ({ afterClosed: () => of('cancel-dvr') }));
        TestBed.configureTestingModule({
            imports: [EpgListViewComponent],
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

        const fixture = TestBed.createComponent(EpgListViewComponent);
        const component = fixture.componentInstance;
        fixture.componentRef.setInput('programs', [
            future,
            programAt(120, 60, 'Another'),
        ]);
        fixture.componentRef.setInput(
            'selectedDate',
            localDateKey(shiftedStartIso)
        );
        fixture.componentRef.setInput('offsetMinutes', 60);
        fixture.componentRef.setInput('channelName', 'Sports One');
        fixture.componentRef.setInput('dvrAvailable', true);
        fixture.componentRef.setInput('dvrContext', {
            playlistId: 'pl-2',
            epgChannelId: 'sports.one',
            channelName: 'Sports One',
        });
        fixture.detectChanges();

        const badges = fixture.nativeElement.querySelectorAll('.dvr-badge');
        expect(badges).toHaveLength(1);

        const events: unknown[] = [];
        component.programActivated.subscribe((event) => events.push(event));
        component.openDetails(
            component.rows().find((r) => r.program.title === 'Offset Show') as EpgListRow
        );

        expect(events).toEqual([
            {
                program: future,
                type: 'cancel-dvr',
                recordingId: 91,
            },
        ]);
    });
});

describe('EpgListViewComponent toolbar action slot', () => {
    @Component({
        imports: [EpgListViewComponent],
        template: `
            <app-epg-list-view [programs]="[]" [collapsed]="collapsed()">
                <button
                    epgToolbarAction
                    type="button"
                    data-testid="host-action"
                >
                    Host action
                </button>
            </app-epg-list-view>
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
                '.g-head [data-testid="host-action"]'
            );
        expect(inToolbar()).not.toBeNull();

        fixture.componentInstance.collapsed.set(true);
        fixture.detectChanges();
        expect(inToolbar()).not.toBeNull();
    });
});

describe('EpgListViewComponent across midnight', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it('focuses the new on-air row when the clock crosses midnight', () => {
        jest.useFakeTimers({
            now: new Date(2026, 5, 28, 23, 59, 45).getTime(),
        });
        TestBed.configureTestingModule({
            imports: [EpgListViewComponent],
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
        const fixture = TestBed.createComponent(EpgListViewComponent);
        fixture.componentRef.setInput('programs', [
            programAt(-60, 60.25, 'Before midnight'),
            programAt(0.25, 60, 'After midnight'),
        ]);
        const emitted: string[] = [];
        fixture.componentInstance.selectedDateChange.subscribe((key) =>
            emitted.push(key)
        );
        fixture.detectChanges();
        expect(fixture.componentInstance.isViewToday()).toBe(true);

        const list = fixture.nativeElement.querySelector(
            '.g-list'
        ) as HTMLElement;
        const scrollTo = jest.fn();
        Object.defineProperty(list, 'scrollTo', { value: scrollTo });
        jest.advanceTimersByTime(40);
        scrollTo.mockClear();
        list.scrollTop = 500;

        jest.advanceTimersByTime(30_000);
        fixture.detectChanges();
        jest.advanceTimersByTime(40);

        expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
        expect(emitted).toEqual(['2026-06-29']);
        expect(fixture.componentInstance.isViewToday()).toBe(true);
        expect(
            fixture.componentInstance.rows().map(({ program }) => program.title)
        ).toContain('After midnight');
    });
});
