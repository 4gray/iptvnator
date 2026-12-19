import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import { EpgProgram, EpgViewMode } from '@iptvnator/shared/interfaces';
import { EpgListViewComponent } from '../epg-list-view/epg-list-view.component';
import type { EpgProgramActivationEvent } from '../epg-program-activation-event';
import { EpgTimelineSummary } from '../epg-timeline/epg-summary.util';
import { EpgTimelineEmptyReason } from '../epg-timeline/epg-timeline-empty-state.component';
import { EPG_SCHEDULE_ONLY_NOTICE_KEY } from '../epg-timeline/epg-schedule-notice.component';
import { EpgTimelineComponent } from '../epg-timeline/epg-timeline.component';

/**
 * The live EPG panel under a player: renders the timeline or the list view,
 * whichever `viewMode` the settings chose, with the shared input/output
 * contract of both. Hosts bind the panel once instead of keeping two copies
 * of the same bindings in an `@if`/`@else`.
 *
 * Defaults equal the views' own, so an input a host leaves out behaves as
 * before. An `[epgToolbarAction]` child reaches the active view's toolbar.
 */
@Component({
    selector: 'app-live-epg-panel',
    templateUrl: './live-epg-panel.component.html',
    styleUrl: './live-epg-panel.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [EpgListViewComponent, EpgTimelineComponent, NgTemplateOutlet],
})
export class LiveEpgPanelComponent {
    readonly viewMode = input<EpgViewMode>('timeline');
    readonly programs = input<EpgProgram[]>([]);
    readonly channelName = input('');
    readonly channelLogo = input('');
    readonly sourceLabel = input('');
    readonly archivePlaybackAvailable = input(false);
    readonly archiveNoticeKey = input(EPG_SCHEDULE_ONLY_NOTICE_KEY);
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
    readonly guideAvailable = input(false);

    readonly programActivated = output<EpgProgramActivationEvent>();
    readonly returnToLive = output<void>();
    readonly selectedDateChange = output<string>();
    readonly openEpgSettings = output<void>();
    readonly retry = output<void>();
    readonly collapsedChange = output<boolean>();
    readonly openGuide = output<void>();
}
