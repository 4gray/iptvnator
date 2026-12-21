import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    Directive,
    input,
    output,
    Type,
} from '@angular/core';
import { LiveEpgPanelComponent } from '@iptvnator/ui/epg';
import { MetadataOverride } from '@angular/core/testing';
import { LIVE_CATEGORIES_POPOVER } from '@iptvnator/portal/shared/util';
import { type PlaybackFallbackRequest } from '@iptvnator/ui/playback';
import {
    EpgProgram,
    RecordingStartMetadata,
    RecordingStoppedEvent,
} from '@iptvnator/shared/interfaces';

/**
 * Stand-ins for the children StalkerLiveStreamLayoutComponent renders, mirroring
 * the real inputs/outputs so specs can assert what the host hands each child
 * without pulling in the players or the EPG timeline.
 */

/** The shell's categories popover, which the layout reaches through a token. */
export const liveCategoriesPopoverProvider = {
    provide: LIVE_CATEGORIES_POPOVER,
    useValue: {
        open: jest.fn(),
        close: jest.fn(),
        showCategoriesPanel: jest.fn(),
    },
};

@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-channel-list-item',
    standalone: true,
    template: '',
})
export class StubChannelListItemComponent {
    readonly name = input('');
    readonly logo = input<string | null | undefined>(null);
    readonly selected = input(false);
    readonly showEpg = input(true);
    readonly isRadio = input(false);
    readonly epgProgram = input<unknown>(null);
    readonly progressPercentage = input(0);
    readonly canFavorite = input(true);
    readonly showFavoriteButton = input(false);
    readonly showProgramInfoButton = input(false);
    readonly showDetailsContextMenu = input(false);
    readonly showContextMenuButton = input(false);
    readonly isFavorite = input(false);
    readonly clicked = output<void>();
    readonly activated = output<void>();
    readonly favoriteToggled = output<void>();
    readonly contextMenuRequested = output<MouseEvent>();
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
    readonly resolveFreshLivePlayback = input<unknown>(null);
    readonly recordingMetadata = input<RecordingStartMetadata | null>(null);
    readonly externalFallbackRequested = output<PlaybackFallbackRequest>();
    readonly recordingStopped = output<RecordingStoppedEvent>();
}

@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-audio-player',
    standalone: true,
    template: '',
})
export class StubAudioPlayerComponent {
    readonly url = input.required<string>();
    readonly icon = input('');
    readonly channelName = input('');
    readonly dispatchAdjacentChannelAction = input(true);
    readonly channelSwitchRequested = output<'next' | 'previous'>();
}

// Matches both live-panel selectors so the host's timeline ↔ list swap can be
// asserted by tag name; both branches share the identical contract.
@Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-epg-timeline, app-epg-list-view',
    standalone: true,
    template: `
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
    readonly archiveDays = input(0);
    readonly activeProgram = input<EpgProgram | null>(null);
    readonly isLivePlayback = input(false);
    readonly loading = input(false);
    readonly emptyReason = input<string>('none');
    readonly selectedDate = input<string | null>(null);
    readonly collapsed = input(false);
    readonly summary = input<{ title?: string } | null>(null);
    readonly summaryLabelKey = input('');
    readonly offsetMinutes = input(0);
    readonly selectedDateChange = output<string>();
    readonly programActivated = output<EpgProgram>();
    readonly returnToLive = output<void>();
    readonly openEpgSettings = output<void>();
    readonly retry = output<void>();
    readonly collapsedChange = output<boolean>();
    // Inputs the shared live EPG panel binds on every view.
    readonly archiveContextKey = input<string | null>(null);
    readonly archiveDownloadAvailable = input(false);
    readonly guideAvailable = input(false);
    readonly openGuide = output<void>();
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
    changeDetection: ChangeDetectionStrategy.Eager,
    selector: 'app-portal-empty-state',
    standalone: true,
    template: `{{ message() }}
        @if (actionLabel()) {
            <button type="button" (click)="action.emit()"></button>
        }`,
})
export class StubPortalEmptyStateComponent {
    readonly variant = input('');
    readonly icon = input('');
    readonly message = input('');
    readonly hint = input<string | null>(null);
    readonly actionLabel = input<string | null>(null);
    readonly action = output<void>();
}

/** Accepts the layout's resizable bindings without touching storage or the DOM. */
@Directive({
    selector: '[appResizable]',
    standalone: true,
})
export class StubResizableDirective {
    readonly minWidth = input<number>(200);
    readonly maxWidth = input<number>(600);
    readonly defaultWidth = input<number>(400);
    readonly storageKey = input<string>('');
}
