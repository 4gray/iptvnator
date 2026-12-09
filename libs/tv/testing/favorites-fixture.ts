import { favoriteContextKey } from '@iptvnator/tv/data-access';
import type {
    FavoriteAddress,
    FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    identity,
    initialData,
    type Source,
    type Media,
    type UserData,
} from '@iptvnator/tv/util';
export const source: Source = {
    id: 'tv-src-1',
    libraryId: 'srv-src-1',
    provider: 'xtream',
    url: 'http://portal.example',
    name: 'Portal',
};
export const context: FavoriteSourceContext = {
    sourceId: 'srv-src-1',
    sourceIncarnation: 'inc-1',
    provider: 'xtream',
};
export const liveItem: Media = {
    id: identity(source, 'live', '42'),
    sourceId: 'tv-src-1',
    providerId: '42',
    kind: 'live',
    title: 'Synthetic Channel',
    raw: {},
};
export const address: FavoriteAddress = {
    instanceId: 'inst-1',
    scope: 'shared',
    sourceId: 'srv-src-1',
    sourceIncarnation: 'inc-1',
    content: { provider: 'xtream', kind: 'live', id: '42' },
};

export function sharedData(extra: Partial<UserData> = {}): UserData {
    return {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared',
        favoritesConsent: 'consent-1',
        favoritesDeviceId: 'tv-1',
        sharedFavoriteContexts: {
            [favoriteContextKey('inst-1', 'srv-src-1')]: context,
        },
        library: {
            url: 'http://library.example/api',
            token: '',
            instanceId: 'inst-1',
            lastSync: 0,
            originals: {},
        },
        ...extra,
    };
}
