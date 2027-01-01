import { NgTemplateOutlet } from '@angular/common';
import { Component, Directive, input, output, Type } from '@angular/core';
import { LiveEpgPanelComponent } from '@iptvnator/ui/epg';
import { MetadataOverride } from '@angular/core/testing';
import {
    Channel,
    EpgProgram,
    RecordingStartMetadata,
    RecordingStoppedEvent,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import type { PlaybackFallbackRequest } from '@iptvnator/ui/playback';
import { LiveEpgPanelSummary } from '@iptvnator/ui/shared-portals';

/**
 * Stand-in for the live EPG panel. Matches both selectors so the host's
 * timeline ↔ list swap can be asserted by tag name; both branches share the
 * identical input/output contract, which this stub has to mirror — an input
 * missing here fails the host template with NG0303 at compile time.
 */
@Component({
    selector: 'app-epg-timeline, app-epg-list-view',
    standalone: true,
    template: '',
})
export class StubEpgTimelineComponent {
    readonly programs = input<EpgProgram[]>([]);
    readonly offsetMinutes = input(0);
    readonly channelName = input('');
    readonly channelLogo = input('');
    readonly archivePlaybackAvailable = input(false);
    readonly archiveNoticeKey = input('');
    readonly archiveContextKey = input<string | null>(null);
    readonly archiveDays = input(0);
    readonly activeProgram = input<EpgProgram | null>(null);
    readonly isLivePlayback = input(true);
    readonly loading = input(false);
    readonly emptyReason = input<string | null>(null);
    readonly selectedDate = input<string | null>(null);
    readonly collapsed = input(false);
    readonly summary = input<LiveEpgPanelSummary | null>(null);
    readonly summaryLabelKey = input('');
    readonly guideAvailable = input(false);
    readonly programActivated = output<{
        program?: EpgProgram;
        type: 'timeshift' | 'live';
    }>();
    readonly returnToLive = output<void>();
    readonly selectedDateChange = output<string>();
    readonly openEpgSettings = output<void>();
    readonly retry = output<void>();
    readonly collapsedChange = output<boolean>();
    readonly openGuide = output<void>();
    // Inputs the shared live EPG panel binds on every view.
    readonly sourceLabel = input('');
    readonly archiveDownloadAvailable = input(false);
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

@Component({
    selector: 'app-channel-list-loading-state',
    standalone: true,
    template: '',
})
export class StubChannelListLoadingStateComponent {
    readonly view = input<string | null>(null);
    readonly showEpg = input(true);
}

@Component({
    selector: 'app-sidebar',
    standalone: true,
    template: '',
})
export class StubSidebarComponent {
    readonly channels = input<Channel[]>([]);
    readonly channelsLoading = input(false);
    readonly showPlaylistHeader = input(false);
    readonly activeView = input('');
    readonly pageHeading = input(true);
    readonly sidebarWidth = input(0);
    readonly sidebarWidthRequested = output<number>();
    readonly sidebarWidthRequestEnded = output<number>();
    readonly sidebarToggleRequested = output<void>();
    readonly selectedGroupChange = output<string | null>();
}

@Component({
    selector: 'app-standby-panel',
    standalone: true,
    template: '<div class="stub-standby-panel">{{ heading() }}</div>',
})
export class StubStandbyPanelComponent {
    readonly heading = input('');
    readonly description = input<string | null>(null);
}

@Component({
    selector: 'app-audio-player',
    standalone: true,
    template: '',
})
export class StubAudioPlayerComponent {
    readonly url = input('');
    readonly icon = input('');
    readonly channelName = input('');
    readonly channelLogo = input('');
    readonly volume = input<number | null>(null);
    readonly playbackSessionKey = input<string | null>(null);
    readonly volumeChange = output<number>();
}

@Component({
    selector: 'app-web-player-view',
    standalone: true,
    template: '',
})
export class StubWebPlayerViewComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly streamUrl = input('');
    readonly title = input('');
    readonly playback = input<unknown>(null);
    readonly startTime = input(0);
    readonly playerOverride = input<VideoPlayer | null>(null);
    readonly volume = input(1);
    readonly timelineSegments = input<unknown>(null);
    readonly recordingMetadata = input<RecordingStartMetadata | null>(null);
    readonly externalFallbackRequested = output<PlaybackFallbackRequest>();
    readonly recordingStopped = output<RecordingStoppedEvent>();
}

@Component({
    selector: 'app-epg-guide',
    standalone: true,
    template: '<div class="stub-guide"></div>',
})
export class StubEpgGuideComponent {
    readonly close = output<void>();
    readonly channelActivated = output<string>();
}

@Component({
    selector: 'app-epg-guide-now-playing',
    standalone: true,
    template: '',
})
export class StubEpgGuideNowPlayingComponent {
    readonly channelName = input('');
    readonly program = input<EpgProgram | null>(null);
    readonly offsetMinutes = input(0);
    readonly collapsed = input(false);
    readonly collapsible = input(true);
    readonly idle = input(false);
    readonly closeRequested = output<void>();
    readonly collapsedChange = output<boolean>();
}

@Directive({
    selector: '[appResizable]',
    standalone: true,
})
export class StubResizableDirective {
    readonly minWidth = input(0);
    readonly maxWidth = input(0);
    readonly defaultWidth = input(0);
    readonly storageKey = input('');
    readonly widthChange = output<number>();
    readonly resizeEnd = output<number>();
    readonly resizeCancel = output<number>();
}
