import { isAllowedArchiveAction } from '../epg-program-activation-event';
import { DatePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    ElementRef,
    inject,
    input,
    linkedSignal,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    EpgDateNavigationDirection,
    getTodayEpgDateKey,
    parseEpgDateKey,
    shiftEpgDateKey,
} from '../epg-date';
import { epgTodayKey, followEpgTodayRollover } from '../epg-today';
import { EpgItemDialogAction } from '../epg-item-description/epg-item-description.component';
import type { EpgProgramActivationEvent } from '../epg-program-activation-event';
import { EpgProgrammeDialogService } from '../epg-programme-dialog.service';
import { epgDialogActionFor } from '../epg-timeline/epg-archive.util';
import { EPG_SCHEDULE_ONLY_NOTICE_KEY } from '../epg-timeline/epg-schedule-notice.component';
import {
    EpgTimelineSummary,
    summaryHasTimeRange,
    summaryHasTitle,
    summaryMinutesLeft,
    summaryProgress,
    summaryTimeMs,
} from '../epg-timeline/epg-summary.util';
import {
    EpgTimelineEmptyReason,
    EpgTimelineEmptyStateComponent,
} from '../epg-timeline/epg-timeline-empty-state.component';
import {
    hasProgramsForDateKey,
    nearestDateKeyWithPrograms,
} from '../epg-timeline/epg-timeline.utils';
import { EpgListScrollController } from './epg-list-scroll.controller';
import { EpgListViewRowComponent } from './epg-list-view-row/epg-list-view-row.component';
import { registerEpgListViewEffects } from './epg-list-view.effects';
import { buildEpgListRows, EpgListRow } from './epg-list-view.utils';

type RenderState = 'loading' | 'list' | EpgTimelineEmptyReason;

/**
 * Vertical, single-day EPG list — a drop-in alternative to `app-epg-timeline`
 * with an identical controlled input/output contract, so hosts swap the two
 * with a plain `@if`. Reuses the timeline's view-agnostic modules (archive
 * gating, summary maths, date helpers, empty-state, details dialog); drops all
 * ribbon geometry, zoom, and horizontal scroll.
 */
@Component({
    selector: 'app-epg-list-view',
    templateUrl: './epg-list-view.component.html',
    styleUrl: './epg-list-view.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        DatePipe,
        EpgListViewRowComponent,
        EpgTimelineEmptyStateComponent,
        MatIcon,
        MatTooltip,
        TranslatePipe,
    ],
})
export class EpgListViewComponent {
    readonly programs = input<EpgProgram[]>([]);
    readonly channelName = input('');
    readonly channelLogo = input('');
    /** Same input as the timeline's. Empty shows the translated
     * "Programme guide", for hosts that pass no label (M3U, unified tab). */
    readonly sourceLabel = input('');
    readonly archivePlaybackAvailable = input(false);
    /** Text of the notice shown when archive playback is unavailable. */
    readonly archiveNoticeKey = input(EPG_SCHEDULE_ONLY_NOTICE_KEY);
    /** Source/channel identity captured by programme details, independent of playback. */
    readonly archiveDownloadAvailable = input(false);
    readonly archiveContextKey = input<string | null>(null);
    readonly archiveDays = input(0);
    readonly activeProgram = input<EpgProgram | null>(null);
    readonly isLivePlayback = input(true);
    readonly loading = input(false);
    readonly emptyReason = input<EpgTimelineEmptyReason>('none');
    readonly selectedDate = input<string | null>(null);
    readonly collapsed = input(false);
    readonly summary = input<EpgTimelineSummary | null>(null);
    readonly summaryLabelKey = input('EPG.CURRENT_PROGRAM');
    readonly offsetMinutes = input(0);
    /** Same as the timeline's: renders the Guide action only when the host can open the programme guide. */
    readonly guideAvailable = input(false);

    readonly programActivated = output<EpgProgramActivationEvent>();
    readonly returnToLive = output<void>();
    readonly selectedDateChange = output<string>();
    readonly openEpgSettings = output<void>();
    readonly retry = output<void>();
    readonly collapsedChange = output<boolean>();
    readonly openGuide = output<void>();

    private readonly destroyRef = inject(DestroyRef);
    private readonly programmeDialog = inject(EpgProgrammeDialogService);
    private readonly translate = inject(TranslateService);

    readonly list = viewChild<ElementRef<HTMLElement>>('list');
    readonly nowMs = signal(Date.now());
    readonly selectedKey = signal<string | null>(null);
    readonly nowStripVisible = signal(false);

    /** Day shown, seeded from the controlled `selectedDate` so a non-today
     * date survives (re)mount and follows host changes — same as the timeline. */
    private readonly viewDayKey = linkedSignal(() => {
        const key = this.selectedDate()?.trim();
        return key ? key : getTodayEpgDateKey();
    });

    private readonly languageTick = injectTranslationTick();
    readonly currentLocale = computed(() => {
        this.languageTick();
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
    });

    readonly rows = computed<EpgListRow[]>(() =>
        buildEpgListRows(this.programs(), this.viewDayKey(), this.nowMs(), {
            archivePlaybackAvailable: this.archivePlaybackAvailable(),
            archiveDays: this.archiveDays(),
            activeProgram: this.activeProgram(),
            offsetMinutes: this.offsetMinutes(),
        })
    );
    readonly nowRow = computed<EpgListRow | null>(
        () => this.rows().find((row) => row.when === 'now') ?? null
    );
    readonly nowRowMinutesLeft = computed(() => {
        const row = this.nowRow();
        return row
            ? Math.max(0, Math.round((row.stopMs - this.nowMs()) / 60_000))
            : null;
    });

    readonly viewDate = computed(() => parseEpgDateKey(this.viewDayKey()));
    private readonly todayKey = epgTodayKey(this.nowMs);
    readonly isViewToday = computed(
        () => this.viewDayKey() === this.todayKey()
    );

    readonly renderState = computed<RenderState>(() => {
        if (this.loading()) {
            return 'loading';
        }
        const reason = this.emptyReason();
        if (reason !== 'none') {
            return reason;
        }
        if (this.programs().length === 0) {
            return 'channel-unmapped';
        }
        if (
            !hasProgramsForDateKey(
                this.programs(),
                this.viewDayKey(),
                this.offsetMinutes()
            )
        ) {
            return 'empty-day';
        }
        return 'list';
    });
    readonly emptyStateReason = computed<EpgTimelineEmptyReason>(() => {
        const state = this.renderState();
        return state === 'loading' || state === 'list' ? 'none' : state;
    });
    readonly hasOtherDays = computed(() => this.programs().length > 0);
    readonly showDateStepper = computed(() => {
        const state = this.renderState();
        return state === 'list' || state === 'empty-day';
    });
    /** "Now" jump: only useful off-today or while watching archive. */
    readonly showJump = computed(
        () =>
            this.renderState() === 'list' &&
            (!this.isViewToday() || !this.isLivePlayback())
    );
    readonly skeletonRows = [0, 1, 2, 3, 4, 5];

    // ── collapsed-summary state (reused from the timeline) ──
    readonly hasSummary = computed(() => summaryHasTitle(this.summary()));
    readonly hasTimeRange = computed(() => summaryHasTimeRange(this.summary()));
    readonly progress = computed(() =>
        summaryProgress(this.summary(), this.nowMs(), this.offsetMinutes())
    );
    readonly minutesLeft = computed(() =>
        summaryMinutesLeft(this.summary(), this.nowMs(), this.offsetMinutes())
    );
    /** Collapsed-header time range in display time (raw summary times shifted). */
    readonly summaryStartMs = computed(() =>
        summaryTimeMs(this.summary()?.start, this.offsetMinutes())
    );
    readonly summaryStopMs = computed(() =>
        summaryTimeMs(this.summary()?.stop, this.offsetMinutes())
    );

    private readonly scroll = new EpgListScrollController({
        list: () => this.list()?.nativeElement,
        isViewToday: () => this.isViewToday(),
        setNowStripVisible: (visible) => this.nowStripVisible.set(visible),
        hasProgramsToday: () =>
            hasProgramsForDateKey(
                this.programs(),
                getTodayEpgDateKey(),
                this.offsetMinutes()
            ),
        commitToday: () => this.commitDay(getTodayEpgDateKey()),
    });

    constructor() {
        followEpgTodayRollover(
            this.todayKey,
            () => this.viewDayKey(),
            (dayKey) => {
                this.commitDay(dayKey);
                this.scroll.resetListScroll();
                this.scroll.focusNowAfterRender();
            }
        );
        registerEpgListViewEffects({
            nowMs: this.nowMs,
            list: () => this.list()?.nativeElement,
            rows: () => this.rows(),
            programs: () => this.programs(),
            isViewToday: () => this.isViewToday(),
            channelName: () => this.channelName(),
            scroll: this.scroll,
        });
    }

    toggleCollapsed(): void {
        this.collapsedChange.emit(!this.collapsed());
    }

    stepDay(direction: EpgDateNavigationDirection): void {
        this.commitDay(shiftEpgDateKey(this.viewDayKey(), direction));
        this.scroll.resetListScroll();
    }

    jumpToNow(): void {
        this.commitDay(getTodayEpgDateKey());
        // Deferred: when jumping from another day, today's rows only exist
        // after the next render. Deliberate user action → animate.
        this.scroll.focusNowAfterRender(true);
    }

    jumpToNearestDay(): void {
        const nearest = nearestDateKeyWithPrograms(
            this.programs(),
            this.nowMs(),
            this.offsetMinutes()
        );
        if (nearest) {
            this.commitDay(nearest);
            this.scroll.resetListScroll();
        }
    }

    onRowActivate(row: EpgListRow): void {
        this.selectedKey.set(row.key);
        if (row.when === 'now') {
            this.returnToLive.emit();
            return;
        }
        if (row.canCatchUp) {
            this.programActivated.emit({
                program: row.program,
                type: 'timeshift',
            });
        }
    }

    onWatch(row: EpgListRow): void {
        this.selectedKey.set(row.key);
        this.programActivated.emit({ program: row.program, type: 'timeshift' });
    }

    openDetails(row: EpgListRow): void {
        const archiveContextKey = this.archiveContextKey();
        this.programmeDialog
            .open({
                ...row.program,
                channelName: this.channelName(),
                channelLogo: this.channelLogo(),
                archiveUrlAvailable: row.canCatchUp,
                archiveDownloadAvailable:
                    this.archiveDownloadAvailable() &&
                    row.when === 'past' &&
                    row.canCatchUp,
                primaryAction: epgDialogActionFor(row.when, row.canCatchUp),
                archiveUnavailableNote:
                    row.when === 'past' && !this.archivePlaybackAvailable(),
            })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((result: EpgItemDialogAction | undefined) => {
                if (archiveContextKey !== this.archiveContextKey()) return;
                if (result === 'live') {
                    this.returnToLive.emit();
                } else if (
                    isAllowedArchiveAction(
                        result,
                        row.canCatchUp,
                        this.archiveDownloadAvailable() && row.when === 'past'
                    )
                ) {
                    this.programActivated.emit({
                        program: row.program,
                        type: result,
                    });
                } else if (result === 'timeshift') {
                    this.selectedKey.set(row.key);
                    this.programActivated.emit({
                        program: row.program,
                        type: 'timeshift',
                    });
                }
            });
    }

    onListScroll(): void {
        this.scroll.updateNowStrip();
    }

    private commitDay(dayKey: string): void {
        if (dayKey === this.viewDayKey()) {
            return;
        }
        this.viewDayKey.set(dayKey);
        this.selectedDateChange.emit(dayKey);
    }
}
