import { computed, inject, Signal } from '@angular/core';
import {
    applyChannelNameStrip,
    getM3uArchiveDays,
    getM3uCatchupWindowEndSeconds,
    isM3uCatchupPlaybackSupported,
} from '@iptvnator/shared/m3u-utils';
import { ResolvedLiveCollectionDetail } from '@iptvnator/portal/shared/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { ProviderCatchUpService } from '@iptvnator/services/provider-catch-up';
import { Channel, EpgItem, EpgProgram } from '@iptvnator/shared/interfaces';
import {
    buildCatchupTimelineSegments,
    type PlayerTimelineSegment,
} from '@iptvnator/ui/playback';
import { LiveEpgPanelSummary } from '@iptvnator/ui/shared-portals';
import {
    getLiveEpgPanelSummary,
    toEpgProgram,
    toLiveEpgPanelSummary,
} from './unified-live-epg-summary.util';
import { UnifiedLiveTimeshift } from './unified-live-catchup';

/**
 * The programme data the EPG panel under the live player renders for
 * whichever channel is selected. The panel's own state (collapsed, day,
 * view) is the shared `createLiveEpgPanelState()`.
 */
export interface UnifiedLiveEpgView {
    readonly offsetMinutes: Signal<number>;
    readonly timelinePrograms: Signal<EpgProgram[]>;
    readonly timelineChannelName: Signal<string>;
    readonly timelineChannelLogo: Signal<string>;
    readonly timelineArchiveAvailable: Signal<boolean>;
    readonly timelineArchiveNoticeKey: Signal<string>;
    readonly timelineArchiveDays: Signal<number>;
    /** The archive window's programmes as seek-bar segments; null live. */
    readonly catchupTimelineSegments: Signal<PlayerTimelineSegment[] | null>;
    readonly panelSummary: Signal<LiveEpgPanelSummary | null>;
    readonly panelSummaryLabelKey: Signal<string>;
}

/**
 * Must run in an injection context (the hosting component's field
 * initializer or constructor).
 */
export function createUnifiedLiveEpgView(options: {
    activeDetail: Signal<ResolvedLiveCollectionDetail | null>;
    activeItem: Signal<UnifiedCollectionItem | null>;
    activeTimeshift: Signal<UnifiedLiveTimeshift | null>;
    isM3uSelection: Signal<boolean>;
    currentM3uChannel: Signal<Channel | null>;
    currentM3uPrograms: Signal<EpgProgram[]>;
    currentPortalEpgItems: Signal<EpgItem[]>;
    /** 30 s tick that re-evaluates "what is on now". */
    progressTick: Signal<number>;
}): UnifiedLiveEpgView {
    const settingsStore = inject(SettingsStore);
    const providerCatchUp = inject(ProviderCatchUpService);
    const offsetMinutes = settingsStore.resolvedEpgOffsetMinutes;

    const currentM3uArchivePlaybackAvailable = computed(() =>
        isM3uCatchupPlaybackSupported(options.currentM3uChannel())
    );

    const timelinePrograms = computed<EpgProgram[]>(() =>
        options.isM3uSelection()
            ? options.currentM3uPrograms()
            : // Portal EPG items normalised to the timeline programme shape.
              options.currentPortalEpgItems().map((item) => toEpgProgram(item))
    );

    // Portal archive: tvArchive === 1 means the provider has
    // timeshift / archive enabled for this channel.
    const portalChannelHasArchive = computed(() => {
        const item = options.activeItem();
        return (
            Number(item?.tvArchive ?? 0) === 1 &&
            Number(item?.tvArchiveDuration ?? 0) > 0
        );
    });

    const timelineArchiveAvailable = computed(() =>
        options.isM3uSelection()
            ? currentM3uArchivePlaybackAvailable()
            : providerCatchUp.enabled() && portalChannelHasArchive()
    );

    return {
        offsetMinutes,
        timelinePrograms,
        timelineChannelName: computed(() =>
            applyChannelNameStrip(
                options.currentM3uChannel()?.name ??
                    options.activeDetail()?.playback?.title,
                settingsStore.stripCountryPrefix?.()
            )
        ),
        timelineChannelLogo: computed(
            () =>
                options.currentM3uChannel()?.tvg?.logo ??
                options.activeDetail()?.playback?.thumbnail ??
                ''
        ),
        timelineArchiveAvailable,
        timelineArchiveNoticeKey: computed(() =>
            providerCatchUp.archiveNoticeKey(
                !options.isM3uSelection() && portalChannelHasArchive()
            )
        ),
        /**
         * Catch-up window (days) for the active channel, so the timeline can
         * gate "Watch" to programmes inside it. Without this the timeline
         * defaults `archiveDays` to 0 (treated as unlimited) and offers
         * catch-up on programmes older than the real archive window.
         *
         * M3U: reads catchup-days / timeshift / tvg-rec from the channel
         * attrs. Portal: tvArchiveDuration is already in days — pass it
         * through, matching `live-stream-layout.controlledArchiveDays`.
         */
        timelineArchiveDays: computed(() => {
            if (!timelineArchiveAvailable()) return 0;

            if (options.isM3uSelection()) {
                return getM3uArchiveDays(options.currentM3uChannel());
            }

            return Math.max(
                0,
                Number(options.activeItem()?.tvArchiveDuration ?? 0) || 0
            );
        }),
        catchupTimelineSegments: computed(() => {
            const timeshift = options.activeTimeshift();
            // M3U catch-up runs up to `lutc`; Xtream's is the programme.
            const windowEnd =
                timeshift && options.isM3uSelection()
                    ? getM3uCatchupWindowEndSeconds(timeshift.url)
                    : null;
            return buildCatchupTimelineSegments(
                timelinePrograms(),
                timeshift?.program,
                windowEnd ?? undefined
            );
        }),
        panelSummary: computed(() => {
            const timeshift = options.activeTimeshift();
            if (timeshift) {
                // Archive summary is frozen — don't track the 30s tick.
                return toLiveEpgPanelSummary(timeshift.program);
            }
            options.progressTick();
            return getLiveEpgPanelSummary(
                options.activeDetail(),
                offsetMinutes()
            );
        }),
        panelSummaryLabelKey: computed(() =>
            options.activeTimeshift()
                ? 'EPG.ARCHIVE_PLAYBACK'
                : 'EPG.CURRENT_PROGRAM'
        ),
    };
}
