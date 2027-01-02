import {
    ResumePrefetch,
    type ResumePrefetchContext,
} from '@iptvnator/tv/data-access';
import { chooseProfileSync } from '@iptvnator/tv/data-access';
import { markUserDataOwner } from '@iptvnator/tv/data-access';
import {
    initialData,
    identity,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import type { ActivityResumePreviewResponse } from '@iptvnator/shared/interfaces/activity-sync';

export const source: Source = {
    id: 'local',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic',
    url: 'https://provider.test/',
    username: 'synthetic',
    password: 'synthetic',
    searchBrowsing: 'server',
};
export const base = chooseProfileSync(
    {
        url: 'https://library.test/api',
        token: 'synthetic',
        instanceId: 'instance',
        lastSync: 0,
        originals: {},
    },
    'all',
    true
);
export const grant = base.profileSync!;
export const library = {
    ...base,
    resumePrefetch: {
        url: grant.url,
        instanceId: grant.instanceId,
        ownerBinding: grant.ownerBinding,
        grantGeneration: grant.generation,
        generation: 'prefetch-generation',
    },
};
export const context: ResumePrefetchContext = {
    library,
    source,
    eligibility: {
        profileId: 'default',
        profilesRevision: 2,
        scope: 'shared',
        instanceId: library.instanceId,
        consentGeneration: 'consent-generation',
        grantGeneration: grant.generation,
        ownerBinding: grant.ownerBinding,
        libraryUrl: grant.url,
        prefetchGeneration: 'prefetch-generation',
    },
};
export const etag = '"generation"';
export const reply: ActivityResumePreviewResponse & {
    profileId: string;
    profilesRevision: number;
} = {
    instanceId: 'instance',
    scope: 'shared',
    sourceEtag: etag,
    context: {
        provider: 'xtream',
        sourceId: 'source',
        sourceIncarnation: 'incarnation',
    },
    revision: 'a'.repeat(64),
    profileId: 'default',
    profilesRevision: 2,
    entries: [],
};
export function selection(owner = {}): UserData {
    return markUserDataOwner(
        {
            ...initialData(),
            library,
            sources: [source],
            activityReadConsent: {
                url: grant.url,
                instanceId: 'instance',
                scope: 'shared',
                generation: 'consent-generation',
            },
        },
        owner,
        'shared'
    );
}
export const client = (value: unknown = reply) => ({
    supportsPrefetch: async () => true,
    catalogueSource: async () => ({ source, etag }),
    prefetch: async () => value,
});

