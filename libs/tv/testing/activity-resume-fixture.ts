import {
    createActivityReadConsent,
    type ActivityEntry,
} from '@iptvnator/tv/data-access';
import { type ActivityResumePreviewResponse } from '@iptvnator/shared/interfaces/activity-sync';
import {
    identity,
    initialData,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';

export const source: Source = {
    id: 'local',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic',
    url: 'https://provider.test/',
    username: 'synthetic',
    password: 'synthetic',
};
export const initial = {
    ...initialData(),
    sources: [source],
    library: {
        url: 'https://library.test/api',
        token: 'synthetic',
        instanceId: 'instance',
        lastSync: 0,
        originals: {},
    },
};
export const data: UserData = {
    ...initial,
    activityReadConsent: createActivityReadConsent(initial, true),
};
export const etag = '"revision"';
export function entry(id = '201', series = '12'): ActivityEntry {
    return {
        address: {
            scope: 'shared',
            instanceId: 'instance',
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
            content: {
                provider: 'xtream',
                kind: 'episode',
                id,
                seriesId: series,
            },
        },
        state: {
            revision: 3,
            generation: 1,
            owner: null,
            watched: false,
            watchedOrigin: null,
            resume: { positionSeconds: 42 },
            updatedAt: '2026-01-01T00:00:00.000Z',
        },
    };
}
export function response(entries = [entry()]): ActivityResumePreviewResponse {
    return {
        instanceId: 'instance',
        scope: 'shared',
        sourceEtag: etag,
        context: {
            provider: 'xtream',
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
        },
        revision: 'a'.repeat(64),
        entries,
        cursor: 'next',
    };
}
export function resetSeries(data: UserData): UserData {
    const item = {
        id: identity(source, 'episode', '12:season:204'),
        kind: 'episode' as const,
        parentId: identity(source, 'series', '12'),
        sourceId: source.id,
        providerId: '204',
        title: 'Synthetic',
        raw: {},
    };
    return {
        ...data,
        positions: {
            [item.id]: {
                item,
                updated: Date.parse('2026-02-01T00:00:00Z'),
                duration: 100,
                seconds: 0,
                reset: true,
            },
        },
    };
}
