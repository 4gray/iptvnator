import { createRandomId } from '@iptvnator/shared/interfaces';
import { assertActivityToken } from '@iptvnator/shared/interfaces/activity-sync';
import type { LibrarySettings, ResumePrefetchGrant } from '@iptvnator/tv/util';
import { validProfileSyncGrant } from './server-profile-sync';

export function validResumePrefetchGrant(library?: LibrarySettings) {
    const sync = validProfileSyncGrant(library);
    const grant = library?.resumePrefetch;
    if (
        sync?.choice !== 'all' ||
        !sync.verified ||
        library?.resumePrefetchDisabled !== undefined
    )
        return undefined;
    // Startup is only an earlier read within this exact existing scope grant.
    // No new scope, activity consent, or profile authorization is created.
    if (grant === undefined)
        return {
            url: sync.url,
            instanceId: sync.instanceId,
            ownerBinding: sync.ownerBinding,
            grantGeneration: sync.generation,
            generation: sync.generation,
        };
    if (!grant) return undefined;
    try {
        assertActivityToken(grant.generation);
        return Object.keys(grant).length === 5 &&
            grant.url === sync.url &&
            grant.instanceId === sync.instanceId &&
            grant.ownerBinding === sync.ownerBinding &&
            grant.grantGeneration === sync.generation
            ? grant
            : undefined;
    } catch {
        return undefined;
    }
}

/** Call only from the explicit device preference control. */
export function chooseResumePrefetch(
    library: LibrarySettings,
    enabled: boolean
): LibrarySettings {
    if (!enabled) {
        const { resumePrefetch: _removed, ...rest } = library;
        return { ...rest, resumePrefetchDisabled: true };
    }
    const sync = validProfileSyncGrant(library);
    if (sync?.choice !== 'all' || !sync.verified)
        throw new Error('Verified all-profile sync is required.');
    if (validResumePrefetchGrant(library)) return library;
    const resumePrefetch: ResumePrefetchGrant = {
        url: sync.url,
        instanceId: sync.instanceId,
        ownerBinding: sync.ownerBinding,
        grantGeneration: sync.generation,
        generation: createRandomId(),
    };
    const { resumePrefetchDisabled: _disabled, ...rest } = library;
    return { ...rest, resumePrefetch };
}
