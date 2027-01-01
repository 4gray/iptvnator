import { createActionGroup, emptyProps, props } from '@ngrx/store';
import {
    Channel,
    EpgProgram,
    Playlist,
    PlaylistMeta,
    PlaylistMetaUpdate,
} from '@iptvnator/shared/interfaces';

export const PlaylistActions = createActionGroup({
    source: 'Playlists',
    events: {
        'Load Playlists': emptyProps(),
        'Personal Scope Changed': emptyProps(),
        'Load Shared Playlists': emptyProps(),
        /** A local projection is already persisted; this only rehydrates the open view. */
        'Hydrate Shared Playlist': props<{
            playlist: Playlist;
            playlistId: string;
            /** A catalog refresh carries raw household activity, not a projection. */
            catalogOnly?: boolean;
        }>(),
        'Load Playlists Success': props<{
            playlists: PlaylistMeta[];
            authoritative?: boolean;
        }>(),
        'Load Playlists Failure': emptyProps(),
        'Add Playlist': props<{
            playlist: Playlist;
            /** One of several: stored without opening it, then reported by
             * `addPlaylistSettled`. */
            inBackground?: boolean;
        }>(),
        'Add Playlist Settled': props<{
            playlistId: string;
            saved: boolean;
        }>(),
        'Add Many Playlists': props<{ playlists: Playlist[] }>(),
        'Playlist Removal Committed': props<{ playlistId: string }>(),
        'Xtream Startup Refresh Committed': props<{
            playlistId: string;
            updateDate: number;
        }>(),
        'Stalker Category Visibility Saved': props<{
            playlistId: string;
            hiddenStalkerCategories: NonNullable<
                Playlist['hiddenStalkerCategories']
            >;
        }>(),
        /** The state is already persisted; this only projects it. */
        'Channel Visibility Saved': props<{
            playlistId: string;
            channelVisibility: NonNullable<Playlist['channelVisibility']>;
        }>(),
        'Update Playlist Meta': props<{
            playlist: PlaylistMetaUpdate;
            /**
             * False when an awaited owner already persisted this exact
             * update and the action only synchronizes NgRx state.
             */
            persist?: boolean;
        }>(),
        'Update Playlist': props<{
            /**
             * Instrumentation-only; stripped before the DB invoke.
             * Never enters the DB worker payload or persisted playlist data.
             */
            operationId?: string;
            playlist: Playlist;
            playlistId: string;
            refreshEpg?: boolean;
            /** False when the caller has already awaited persistence. */
            persist?: boolean;
        }>(),
        'Update Many Playlists': props<{ playlists: Playlist[] }>(),
        'Parse Playlist': props<{
            autoImportEpg?: boolean;
            uploadType: 'FILE' | 'URL' | 'TEXT';
            playlist: string;
            title: string;
            path?: string;
        }>(),
        'Set Active Playlist': props<{ playlistId: string }>(),
        'Update Playlist Positions': props<{
            positionUpdates: { id: string; changes: { position: number } }[];
        }>(),
        'Remove All Playlists': emptyProps(),
        'Handle Adding Playlist By Url': props<{
            isTemporary: boolean;
            playlist: Playlist;
        }>(),
    },
});

export const ChannelActions = createActionGroup({
    source: 'Channels',
    events: {
        'Set Channels Loading': props<{ loading: boolean }>(),
        'Set Channels': props<{ channels: Channel[] }>(),
        'Set Active Channel': props<{
            channel: Channel;
            startPlayback?: boolean;
            skipExternalPlayback?: boolean;
        }>(),
        'Set Active Channel Success': props<{ channel: Channel }>(),
        'Reset Active Channel': emptyProps(),
        'Set Adjacent Channel As Active': props<{
            direction: 'next' | 'previous';
        }>(),
    },
});

export const EpgActions = createActionGroup({
    source: 'EPG',
    events: {
        'Set Active Epg Program': props<{ program: EpgProgram }>(),
        'Set Active Playback Url': props<{
            playbackUrl: string;
            program?: EpgProgram;
        }>(),
        'Set Current Epg Program': props<{ program: EpgProgram }>(),
        'Reset Active Epg Program': emptyProps(),
        'Return To Live Playback': emptyProps(),
        'Set Epg Available Flag': props<{ value: boolean }>(),
    },
});

export const FavoritesActions = createActionGroup({
    source: 'Favorites',
    events: {
        'Update Favorites': props<{ channel: Channel }>(),
        'Set Favorites': props<{ channelIds: string[] }>(),
        'Hydrate Favorites': props<{
            channelIds: string[];
            playlistId?: string;
        }>(),
    },
});
