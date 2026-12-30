import { inject, untracked } from '@angular/core';
import { Store } from '@ngrx/store';
import { ChannelActions, EpgActions } from '@iptvnator/m3u-state';
import {
    OPEN_M3U_CHANNEL_ID_STATE_KEY,
    OPEN_M3U_CHANNEL_URL_STATE_KEY,
    resolveOpenM3uChannelId,
    isOpenM3uChannelTarget,
    resolveOpenM3uChannelUrl,
} from '@iptvnator/portal/shared/util';
import type { Channel, EpgProgram } from '@iptvnator/shared/interfaces';
import {
    MiniPlayerService,
    returnStateForMiniPlayer,
} from '@iptvnator/ui/playback/mini-player';
import { isSameChannelEntry } from '../epg-guide/channel-entry-identity.util';

/** Only held by the running window. Router history gets the channel id. */
class ChannelReturn {
    constructor(
        readonly playlistId: string,
        readonly channel: Channel,
        readonly isArchive: boolean,
        readonly program: EpgProgram | undefined
    ) {}
}

// As in the guide, two groups can share both the id and stream URL.
function matchingRow(
    channels: readonly Channel[],
    isTarget: (channel: Channel) => boolean,
    original?: Channel
) {
    if (!original) return channels.find(isTarget);
    const sameId = channels.filter(isTarget);
    return (
        sameId.find((row) => isSameChannelEntry(row, original)) ??
        sameId.find((row) => row.url === original.url) ??
        sameId[0]
    );
}

/**
 * Catch-up has no catalog identity of its own. Keep its programme with
 * the window so the player can restore the archive and its live toggle.
 */
export function connectM3uMiniPlayer(page: {
    activePlaylistId(): string | null | undefined;
    activeChannel(): Channel | undefined | null;
    activePlaybackUrl(): string | null;
    activeEpgProgram(): EpgProgram | undefined | null;
}) {
    const miniPlayer = inject(MiniPlayerService);
    const store = inject(Store);
    returnStateForMiniPlayer(() => {
        const playlistId = page.activePlaylistId();
        const channel = page.activeChannel();
        if (!playlistId || !channel?.id) return null;
        return {
            [OPEN_M3U_CHANNEL_ID_STATE_KEY]: channel.id,
            [OPEN_M3U_CHANNEL_URL_STATE_KEY]: undefined,
            m3u: new ChannelReturn(
                playlistId,
                channel,
                !!page.activePlaybackUrl(),
                page.activeEpgProgram() ?? undefined
            ),
        };
    });

    function returningChannel() {
        const target = (
            miniPlayer.session()?.returnState as { m3u?: unknown } | null
        )?.m3u;
        return target instanceof ChannelReturn &&
            target.playlistId === page.activePlaylistId()
            ? target
            : null;
    }

    // Favorites and recent play in a collection without a VideoPlayerComponent.
    // Only use the running stream for the same playlist and row.
    function collectionUrl(id: string) {
        const session = miniPlayer.session();
        const identity = session?.playback.catalogIdentity;
        if (
            session &&
            identity &&
            identity.playlistId === page.activePlaylistId() &&
            String(identity.id) === id &&
            /^\/workspace\/playlists\/[^/]+\/(?:favorites|recent)(?:[/?#]|$)/.test(
                session.returnUrl
            )
        )
            return session.playback.streamUrl;
        return undefined;
    }

    function refreshedChannel(
        id: string,
        channels: readonly Channel[],
        original?: Channel
    ) {
        const url = original?.url ?? collectionUrl(id);
        if (!url) return;
        const matches = channels.filter((channel) => channel.url === url);
        return matches.length === 1 ? matches[0] : undefined;
    }

    function openChannel(channel: Channel, refreshed: boolean) {
        const session = miniPlayer.session();
        const archive = returningChannel();
        if (
            session &&
            archive?.isArchive &&
            (archive.channel.id === channel.id || refreshed) &&
            miniPlayer.returnPosition(session.playback.streamUrl) !== undefined
        ) {
            // Select and apply the override in the same turn. Never launch
            // the live stream or take an address from browser history.
            store.dispatch(
                ChannelActions.setActiveChannel({
                    channel,
                    skipExternalPlayback: true,
                })
            );
            store.dispatch(
                EpgActions.setActivePlaybackUrl({
                    playbackUrl: session.playback.streamUrl,
                    program: archive.program,
                })
            );
        } else {
            store.dispatch(ChannelActions.setActiveChannel({ channel }));
        }
    }
    return (
        state: Record<string, unknown> | undefined,
        channels: readonly Channel[],
        currentView: string,
        activeChannel: Channel | undefined | null
    ): boolean => {
        if (!channels.length || !state) return false;
        const id = currentView === 'all' ? resolveOpenM3uChannelId(state) : '';
        const value =
            currentView === 'all'
                ? resolveOpenM3uChannelUrl(state, channels)
                : currentView === 'recent'
                  ? state['openRecentChannelUrl']
                  : undefined;
        const url = typeof value === 'string' ? value.trim() : '';
        if (!id && !url) return false;
        const isTarget = (channel: Channel) =>
            isOpenM3uChannelTarget(state, channel, url);
        const saved = id ? returningChannel()?.channel : undefined;
        const original = saved?.id === id ? saved : undefined;
        if (
            activeChannel &&
            isTarget(activeChannel) &&
            (!original || isSameChannelEntry(activeChannel, original))
        )
            return true;
        const exact = matchingRow(channels, isTarget, original);
        const channel =
            exact ??
            (id ? refreshedChannel(id, channels, original) : undefined);
        if (!channel) return false;
        untracked(() => openChannel(channel, !exact));
        return true;
    };
}
