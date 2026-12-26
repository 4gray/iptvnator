import { inject } from '@angular/core';
import { Store } from '@ngrx/store';
import { ChannelActions, EpgActions } from '@iptvnator/m3u-state';
import {
    OPEN_M3U_CHANNEL_ID_STATE_KEY,
    OPEN_M3U_CHANNEL_URL_STATE_KEY,
} from '@iptvnator/portal/shared/util';
import type { Channel, EpgProgram } from '@iptvnator/shared/interfaces';
import {
    MiniPlayerService,
    returnStateForMiniPlayer,
} from '@iptvnator/ui/playback/mini-player';

/** Only held by the running window. Router history gets the channel id. */
class ArchiveReturn {
    constructor(
        readonly playlistId: string,
        readonly channelId: string,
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
        const id = page.activeChannel()?.id;
        if (!playlistId || !id) return null;
        // Browser Back can carry the URL the page was originally opened with.
        const target = {
            [OPEN_M3U_CHANNEL_ID_STATE_KEY]: id,
            [OPEN_M3U_CHANNEL_URL_STATE_KEY]: undefined,
        };
        if (!page.activePlaybackUrl()) return target;
        return {
            ...target,
            archive: new ArchiveReturn(
                playlistId,
                id,
                page.activeEpgProgram() ?? undefined
            ),
        };
    });

    return (channel: Channel) => {
        const session = miniPlayer.session();
        const archive = (session?.returnState as { archive?: unknown } | null)
            ?.archive;
        if (
            session &&
            archive instanceof ArchiveReturn &&
            archive.playlistId === page.activePlaylistId() &&
            archive.channelId === channel.id &&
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
    };
}
