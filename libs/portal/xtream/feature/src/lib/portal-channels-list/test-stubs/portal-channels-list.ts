import { of, Subject } from 'rxjs';
import type { FavoriteItem } from '@iptvnator/portal/xtream/data-access';

export function buildEpgItem(params: {
    id: string;
    title: string;
    start: string;
    stop: string;
    startTimestamp: number;
    stopTimestamp: number;
}) {
    return {
        id: params.id,
        epg_id: `epg-${params.id}`,
        title: params.title,
        description: `${params.title} description`,
        lang: 'en',
        start: params.start,
        end: params.stop,
        stop: params.stop,
        channel_id: 'channel-1',
        start_timestamp: String(params.startTimestamp),
        stop_timestamp: String(params.stopTimestamp),
    };
}

export const demoPlaylist = {
    id: 'playlist-1',
    password: 'secret',
    serverUrl: 'http://demo.example',
    username: 'demo',
};

export const outgoingFavorite: FavoriteItem = {
    content_id: 50,
    playlist_id: 'synthetic-playlist',
    type: 'live',
    title: 'Synthetic old channel',
    category_id: 1,
    xtream_id: 50,
};
export const incomingFavorite: FavoriteItem = {
    ...outgoingFavorite,
    content_id: 51,
    xtream_id: 51,
    title: 'Synthetic new channel',
};

export function createTranslateStub() {
    return {
        instant: (key: string) =>
            key === 'CHANNELS.LOADING' ? 'Loading channels...' : key,
        get: (key: string) =>
            of(key === 'CHANNELS.LOADING' ? 'Loading channels...' : key),
        stream: (key: string) =>
            of(key === 'CHANNELS.LOADING' ? 'Loading channels...' : key),
        onLangChange: new Subject(),
        onTranslationChange: new Subject(),
        onDefaultLangChange: new Subject(),
        currentLang: 'en',
        defaultLang: 'en',
    };
}
