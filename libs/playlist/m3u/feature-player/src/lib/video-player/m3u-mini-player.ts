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

/** Only held by the running window. Router history gets the channel id. */
class ChannelReturn {
    constructor(
        readonly playlistId: string,
        readonly channelId: string,
        readonly channelUrl: string,
        readonly isArchive: boolean,
        readonly program: EpgProgram | undefined
    ) {}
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
                channel.id,
                channel.url,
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

    // A refresh can regenerate row ids. The address stays in memory and
    // can identify a replacement only when no other row shares it.
    function refreshedChannel(id: string, channels: readonly Channel[]) {
        const source = returningChannel();
        if (!source || source.channelId !== id) return;
        const matches = channels.filter(
            (channel) => channel.url === source.channelUrl
        );
        return matches.length === 1 ? matches[0] : undefined;
    }

    function openChannel(channel: Channel, refreshed: boolean) {
        const session = miniPlayer.session();
        const archive = returningChannel();
        if (
            session &&
            archive?.isArchive &&
            (archive.channelId === channel.id || refreshed) &&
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
        if (activeChannel && isTarget(activeChannel)) return true;
        const exact = channels.find(isTarget);
        const channel =
            exact ?? (id ? refreshedChannel(id, channels) : undefined);
        if (!channel) return false;
        untracked(() => openChannel(channel, !exact));
        return true;
    };
}
