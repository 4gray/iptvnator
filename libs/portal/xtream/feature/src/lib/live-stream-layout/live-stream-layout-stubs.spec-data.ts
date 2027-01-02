import { RecentlyAddedLiveEpg } from '../recently-added/recently-added-live-epg';
import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    signal,
    Type,
} from '@angular/core';
import { MetadataOverride } from '@angular/core/testing';
import {
    EpgItem,
    EpgProgram,
    RecordingStartMetadata,
    RecordingStoppedEvent,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    EpgProgramActivationEvent,
    EpgTimelineSummary,
    LiveEpgPanelComponent,
} from '@iptvnator/ui/epg';
import { PlaybackFallbackRequest } from '@iptvnator/ui/playback';

@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-portal-channels-list',
    standalone: true,
    template: '<div data-test-id="portal-channels-list-stub"></div>',
})
export class StubPortalChannelsListComponent {
    readonly sortMode = input<'server' | 'name-asc' | 'name-desc'>('server');
    readonly channelsOverride = input<unknown[] | null>(null);
    readonly searchTermInput = input('');
    readonly searchClearable = input(false);
    readonly clearSearchRequested = output<void>();
    readonly revealRequest = input<unknown>(null);
    readonly filteredChannels = signal<unknown[]>([]);
    readonly playClicked = output<unknown>();
    readonly playbackRequested = output<unknown>();
}

@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-grid-list',
    standalone: true,
    template: '<div data-test-id="grid-list-stub"></div>',
})
export class StubGridListComponent {
    readonly items = input<unknown[]>([]);
    readonly showEpg = input(false);
    readonly isLoading = input(false);
    readonly isAppending = input(false);
    readonly appendError = input(false);
    readonly searchTerm = input('');
    readonly variant = input<'poster' | 'logo'>('poster');
    readonly type = input<string>();
    readonly itemClicked = output<unknown>();
    readonly retryLoadMore = output<void>();
}

@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-web-player-view',
    standalone: true,
    template: '',
})
export class StubWebPlayerViewComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly streamUrl = input('');
    readonly title = input('');
    readonly playback = input<unknown>(null);
    readonly timelineSegments = input<unknown>(null);
    readonly recordingMetadata = input<RecordingStartMetadata | null>(null);
    readonly externalFallbackRequested = output<PlaybackFallbackRequest>();
    readonly playbackStarted = output<ResolvedPortalPlayback>();
    readonly playbackFailed = output<string>();
    readonly hasStartedPlayback = signal(false);
    readonly retryFailedPlayback = jest.fn(() => false);
    readonly recordingStopped = output<RecordingStoppedEvent>();
}

// Matches both live-panel selectors so the host's timeline ↔ list swap can be
// asserted by tag name; both branches share the identical contract.
@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-epg-timeline, app-epg-list-view',
    standalone: true,
    template: `
        <div class="live-epg-panel-label">{{ summaryLabelKey() }}</div>
        <div class="live-epg-panel-summary">{{ summary()?.title }}</div>
    `,
})
export class StubEpgTimelineComponent {
    readonly programs = input<EpgProgram[]>([]);
    readonly channelName = input('');
    readonly channelLogo = input('');
    readonly sourceLabel = input('');
    readonly archivePlaybackAvailable = input(false);
    readonly archiveNoticeKey = input('');
    readonly archiveDownloadAvailable = input(false);
    readonly archiveContextKey = input<string | null>(null);
    readonly archiveDays = input(0);
    readonly activeProgram = input<EpgProgram | null>(null);
    readonly isLivePlayback = input(true);
    readonly loading = input(false);
    readonly selectedDate = input<string | null>(null);
    readonly collapsed = input(false);
    readonly summary = input<EpgTimelineSummary | null>(null);
    readonly summaryLabelKey = input('');
    readonly offsetMinutes = input(0);
    readonly programActivated = output<EpgProgramActivationEvent>();
    readonly guideAvailable = input(false);
    readonly openGuide = output<void>();
    readonly returnToLive = output<void>();
    readonly selectedDateChange = output<string>();
    readonly collapsedChange = output<boolean>();
    // Inputs the shared live EPG panel binds on every view.
    readonly emptyReason = input<string | null>('none');
    readonly openEpgSettings = output<void>();
    readonly retry = output<void>();
}

/**
 * `TestBed.overrideComponent` arguments that render the stub inside the real
 * `app-live-epg-panel` the host uses: `.overrideComponent(...EPG_PANEL_STUB)`.
 */
export const EPG_PANEL_STUB: [
    Type<LiveEpgPanelComponent>,
    MetadataOverride<Component>,
] = [
    LiveEpgPanelComponent,
    { set: { imports: [NgTemplateOutlet, StubEpgTimelineComponent] } },
];

export const sampleChannel = {
    xtream_id: 101,
    name: 'Channel 101',
    stream_icon: 'channel-101.png',
    tv_archive: 1,
    tv_archive_duration: 3,
};
export const playlist = {
    id: 'playlist-1',
    serverUrl: 'http://demo.example',
    username: 'demo',
    password: 'secret',
};

export const HOUR = 3600;
const T0 = Date.parse('2026-04-04T10:00:00.000Z') / 1000;

export function epgItem(
    title: string,
    fromHour: number,
    toHour: number
): EpgItem {
    const start = new Date((T0 + fromHour * HOUR) * 1000).toISOString();
    const stop = new Date((T0 + toHour * HOUR) * 1000).toISOString();
    return {
        id: title,
        epg_id: `epg-${title}`,
        title,
        description: '',
        lang: 'en',
        start,
        stop,
        end: stop,
        channel_id: 'channel-101',
        start_timestamp: String(T0 + fromHour * HOUR),
        stop_timestamp: String(T0 + toHour * HOUR),
    };
}

/**
 * The "All channels" overview asks the guide through `RecentlyAddedLiveEpg`,
 * whose queue needs the provider client: `.overrideProvider(...LIVE_ROOT_EPG_STUB)`.
 */
export const LIVE_ROOT_EPG_STUB: [
    typeof RecentlyAddedLiveEpg,
    { useValue: Partial<RecentlyAddedLiveEpg> },
] = [
    RecentlyAddedLiveEpg,
    {
        useValue: {
            enabled: signal(false),
            program: () => null,
            view: () => ({
                nowTitle: null,
                progress: null,
                timeRange: null,
                pending: false,
                onAir: false,
            }),
            setVisible: () => undefined,
        } as Partial<RecentlyAddedLiveEpg>,
    },
];
