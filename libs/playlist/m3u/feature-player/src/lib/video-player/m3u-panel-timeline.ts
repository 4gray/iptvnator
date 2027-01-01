import { computed, type Signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { resolveChannelEpgLookupKey } from '@iptvnator/m3u-state';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import { Channel } from '@iptvnator/shared/interfaces';
import type {
    EpgGuideCatchUp,
    EpgGuideChannel,
    PanelTimelineLoad,
} from '@iptvnator/ui/epg';
import { isSameChannelEntry } from '../epg-guide/channel-entry-identity.util';
import { M3uEpgGuideSourceService } from '../epg-guide/m3u-epg-guide-source.service';
import { createM3uChannelPlaybackRequest } from './m3u-channel-playback-actions';

export interface M3uPanelTimelineDeps {
    /** The panel's channels (inline-playable rows only). */
    readonly channels: Signal<readonly Channel[]>;
    readonly activeChannel: Signal<Channel | null | undefined>;
    readonly stripCountryPrefix: Signal<boolean | undefined>;
    readonly guideSource: M3uEpgGuideSourceService;
    readonly store: Store;
}

/**
 * The fullscreen panel's timeline for an M3U playlist. Rows are the panel's
 * own channels; ids carry the row position (`<index>:<Channel.id>`) because
 * playlist ids can repeat. Programmes come from the guide source's batch
 * read, which only needs each row's EPG key: one worker query per visible
 * chunk, no network.
 */
export function createM3uPanelTimeline(deps: M3uPanelTimelineDeps) {
    const entries = computed(() =>
        deps.channels().map((channel, index) => ({
            rowId: `${index}:${channel.id}`,
            channel,
        }))
    );
    const byRowId = computed(
        () => new Map(entries().map((entry) => [entry.rowId, entry.channel]))
    );
    const rows = computed<EpgGuideChannel[]>(() => {
        const strip = deps.stripCountryPrefix();
        return entries().map(({ rowId, channel }, index) => ({
            id: rowId,
            number: index + 1,
            name: applyChannelNameStrip(channel.name, strip) || channel.name,
            logoUrl: channel.tvg?.logo?.trim() || null,
            epgKey: resolveChannelEpgLookupKey(channel) || null,
        }));
    });
    const activeRowId = computed(() => {
        const active = deps.activeChannel();
        if (!active) return null;
        const sameId = entries().filter(
            (entry) => entry.channel.id === active.id
        );
        const match =
            sameId.find((entry) => isSameChannelEntry(entry.channel, active)) ??
            sameId.find((entry) => entry.channel.url === active.url) ??
            sameId[0];
        return match?.rowId ?? null;
    });
    const loadPrograms: PanelTimelineLoad = (window) =>
        deps.guideSource.loadPrograms(window);
    const catchUp: EpgGuideCatchUp = deps.guideSource.createCatchUp((row) =>
        byRowId().get(row.id)
    );

    return {
        rows,
        activeRowId,
        loadPrograms,
        catchUp,
        activate(row: EpgGuideChannel): void {
            const channel = byRowId().get(row.id);
            if (channel) {
                deps.store.dispatch(createM3uChannelPlaybackRequest(channel));
            }
        },
    };
}
