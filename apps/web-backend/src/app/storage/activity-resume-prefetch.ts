import type { Request } from 'express';
import {
    ACTIVITY_RESUME_PREVIEW_MAX_LIMIT,
    assertActivityToken,
    type ActivityResumePrefetchResponse,
} from '@iptvnator/shared/interfaces/activity-sync';
import {
    DEFAULT_PROFILE_ID,
    isProfileId,
    parsePersonalScope,
} from '@iptvnator/shared/interfaces/profiles';
import type { ServerStorage } from './server-storage';
import type { ServerActivityService } from './activity-service';
import { StorageRequestError } from './storage-route-errors';
import { scopeQuery } from './profile-scope-guard';

/** Keep this distinct from the selected profile read. The common activity
 * middleware and paired-access guard have already authenticated the caller.
 * Eligibility, source identity and compact projection share one DB snapshot;
 * no speculative read initializes a missing source context. */
export function resumePrefetch(
    storage: ServerStorage,
    service: ServerActivityService,
    req: Request<{ id: string }>
): ActivityResumePrefetchResponse {
    const {
        profileId,
        profilesRevision,
        scope: requestedScope,
        limit,
    } = req.query;
    if (
        (profileId !== DEFAULT_PROFILE_ID && !isProfileId(profileId)) ||
        typeof profilesRevision !== 'string' ||
        !/^(0|[1-9][0-9]{0,15})$/.test(profilesRevision) ||
        !Number.isSafeInteger(Number(profilesRevision)) ||
        typeof requestedScope !== 'string' ||
        typeof limit !== 'string' ||
        !/^[1-9][0-9]?$/.test(limit) ||
        Number(limit) > ACTIVITY_RESUME_PREVIEW_MAX_LIMIT ||
        Object.keys(req.query).some(
            (key) =>
                !['profileId', 'profilesRevision', 'scope', 'limit'].includes(
                    key
                )
        )
    ) {
        throw new StorageRequestError(
            400,
            'invalid_resume_prefetch',
            'Invalid resume prefetch request.'
        );
    }
    try {
        assertActivityToken(req.params.id);
        parsePersonalScope(requestedScope);
    } catch {
        throw new StorageRequestError(
            400,
            'invalid_resume_prefetch',
            'Invalid resume prefetch request.'
        );
    }
    return storage.database.transaction(() => {
        const current = storage.profiles.snapshot();
        const profile = current.profiles.find((item) => item.id === profileId);
        if (
            !current.enabled ||
            current.revision !== Number(profilesRevision) ||
            !profile ||
            profile.kids ||
            profile.hasPin ||
            profile.scope !== requestedScope
        ) {
            throw new StorageRequestError(
                409,
                'profile_prefetch_unavailable',
                'Profile prefetch is no longer available.'
            );
        }
        const scope = scopeQuery(storage, req);
        const sourceEtag = req.get('if-match');
        if (
            !sourceEtag ||
            !/^"[\x21\x23-\x7e]{1,510}"$/.test(sourceEtag) ||
            sourceEtag !== storage.revisions.etag(req.params.id)
        ) {
            throw new StorageRequestError(
                412,
                'catalogue_source_changed',
                'Source changed. Refresh and retry.'
            );
        }
        const context = service.context(req.params.id, false);
        if (context.provider !== 'xtream') {
            throw new StorageRequestError(
                409,
                'source_prefetch_unavailable',
                'Source prefetch is not available.'
            );
        }
        return {
            ...service.states.resumePreview(
                storage.database.instanceId,
                context,
                sourceEtag,
                scope,
                Number(limit)
            ),
            profileId: profile.id,
            profilesRevision: current.revision,
        };
    });
}
