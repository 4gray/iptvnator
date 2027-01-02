import {
    ACTIVITY_RESUME_PREVIEW_MAX_LIMIT,
    assertActivityToken,
} from '@iptvnator/shared/interfaces/activity-sync';
import {
    DEFAULT_PROFILE_ID,
    isProfileId,
} from '@iptvnator/shared/interfaces/profiles';
import type { LibrarySettings, Source, UserData } from '@iptvnator/tv/util';
import {
    ActivityResumeLibrary,
    readResumeSourceEtag,
    verifyResumePage,
    type ResumePreviewPage,
    type ResumeSourceReader,
} from './activity-resume-preview';
import { activityReadEnabled, sameActivitySource } from './activity-projection';
import { sameVerifiedSyncConnection } from './server-profile-sync';
import { userDataOwner, userDataScope } from './profile-runtime-owner';
import type { ResumePrefetchEligibility } from './resume-prefetch-eligibility';
import { validResumePrefetchGrant } from './resume-prefetch-grant';
import { warmResumePrefetchArtwork } from './resume-prefetch-artwork';
import type { ServerCatalogueLibrary } from './server-catalogue-library';

import { supportsResumePrefetch } from './prefetch-profile-list';

export interface ResumePrefetchContext {
    readonly eligibility: ResumePrefetchEligibility;
    readonly library: LibrarySettings;
    readonly source: Source;
}

function validContext(context: ResumePrefetchContext) {
    const { eligibility: e, library, source } = context;
    const optIn = validResumePrefetchGrant(library);
    try {
        assertActivityToken(e.consentGeneration);
        assertActivityToken(e.prefetchGeneration);
        return (
            !!source.libraryId &&
            source.provider === 'xtream' &&
            (e.profileId === DEFAULT_PROFILE_ID || isProfileId(e.profileId)) &&
            e.scope ===
                (e.profileId === DEFAULT_PROFILE_ID
                    ? 'shared'
                    : `profile:${e.profileId}`) &&
            Number.isSafeInteger(e.profilesRevision) &&
            e.profilesRevision >= 0 &&
            !!optIn &&
            optIn.url === e.libraryUrl &&
            optIn.instanceId === e.instanceId &&
            optIn.ownerBinding === e.ownerBinding &&
            optIn.grantGeneration === e.grantGeneration &&
            optIn.generation === e.prefetchGeneration
        );
    } catch {
        return false;
    }
}

function equalContext(
    a: ResumePrefetchContext,
    b: ResumePrefetchContext | undefined
) {
    if (!b || !validContext(b)) return false;
    const x = a.eligibility,
        y = b.eligibility;
    return (
        x.profileId === y.profileId &&
        x.scope === y.scope &&
        x.profilesRevision === y.profilesRevision &&
        x.instanceId === y.instanceId &&
        x.consentGeneration === y.consentGeneration &&
        x.grantGeneration === y.grantGeneration &&
        x.prefetchGeneration === y.prefetchGeneration &&
        x.libraryUrl === y.libraryUrl &&
        x.ownerBinding === y.ownerBinding &&
        sameVerifiedSyncConnection(a.library, b.library) &&
        sameActivitySource({ sources: [b.source] } as UserData, a.source)
    );
}

class ResumePrefetchLibrary extends ActivityResumeLibrary {
    async supportsPrefetch(signal: AbortSignal) {
        if (this.canUseNativeTransport()) return true;
        this.requireProfileRequest(signal);
        const info = await this.inspect(signal);
        this.requireProfileRequest(signal);
        return supportsResumePrefetch(info.capabilities);
    }

    async prefetch(
        source: Source,
        etag: string,
        e: ResumePrefetchEligibility,
        limit: number,
        signal: AbortSignal,
        stillEligible: () => boolean
    ) {
        if (!(await this.supportsPrefetch(signal)))
            throw new Error('Resume prefetch unavailable.');
        if (!stillEligible() || signal.aborted)
            throw new Error('Resume prefetch cancelled.');
        const query = new URLSearchParams();
        query.set('profileId', e.profileId);
        query.set('profilesRevision', String(e.profilesRevision));
        query.set('scope', e.scope);
        query.set('limit', String(limit));
        return this.profileRequest(
            '/activity/sources/' +
                encodeURIComponent(source.libraryId!) +
                '/resume-prefetch?' +
                query,
            signal,
            { headers: { 'If-Match': etag }, cache: 'no-store' }
        );
    }
}

type PrefetchClient = ResumeSourceReader &
    Pick<ResumePrefetchLibrary, 'prefetch' | 'supportsPrefetch'> &
    Partial<Pick<ServerCatalogueLibrary, 'supportsWarmArtwork' | 'catalogue'>>;

/** A volatile first-page handle. The current callback must revalidate the explicit
 * device opt-in and per-profile eligibility, including fresh profile-list revision.
 * No payload is returned until a normally activated, still-current owner claims it. */
export class ResumePrefetch {
    private readonly controller = new AbortController();
    private readonly pending: Promise<ResumePreviewPage | undefined>;
    private readonly artworkReady: Promise<void>;
    private readonly posters = new Map<string, string>();
    private claimed = false;
    private finished = false;
    constructor(
        private readonly started: ResumePrefetchContext,
        private readonly current: () => ResumePrefetchContext | undefined,
        limit: number,
        private readonly client: PrefetchClient = new ResumePrefetchLibrary(
            started.library.url,
            started.library.token,
            started.library.instanceId,
            started.library.access
        )
    ) {
        this.pending = this.load(client, limit)
            .catch(() => undefined)
            .then((page) => {
                this.finished = true;
                return page;
            });
        this.artworkReady = this.pending.then((page) =>
            this.warmArtwork(page, client)
        );
    }
    discard() {
        this.controller.abort();
        this.posters.clear();
    }
    private async warmArtwork(
        page: ResumePreviewPage | undefined,
        client: PrefetchClient
    ) {
        if (
            !page ||
            !this.owns() ||
            !client.supportsWarmArtwork ||
            !client.catalogue
        )
            return;
        await warmResumePrefetchArtwork(
            page,
            this.started.source,
            {
                supportsWarmArtwork: client.supportsWarmArtwork.bind(client),
                catalogue: client.catalogue.bind(client),
            },
            this.controller.signal,
            () => this.owns(),
            (posters) => {
                if (this.owns())
                    for (const [id, url] of posters) this.posters.set(id, url);
            }
        );
    }
    settled() {
        return this.finished;
    }
    async ready() {
        await this.artworkReady;
    }
    private owns() {
        return (
            !this.controller.signal.aborted &&
            validContext(this.started) &&
            equalContext(this.started, this.current())
        );
    }
    private async load(client: PrefetchClient, limit: number) {
        if (
            !this.owns() ||
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > ACTIVITY_RESUME_PREVIEW_MAX_LIMIT
        )
            return;
        const { source, eligibility: e } = this.started;
        const signal = this.controller.signal;
        if (!(await client.supportsPrefetch(signal)) || !this.owns()) return;
        const etag = await readResumeSourceEtag(client, source, signal);
        if (!this.owns()) return;
        const value = await client.prefetch(
            source,
            etag,
            e,
            limit,
            signal,
            () => this.owns()
        );
        if (!this.owns() || !value || typeof value !== 'object') return;
        const reply = value as {
            profileId?: unknown;
            profilesRevision?: unknown;
        };
        if (
            reply.profileId !== e.profileId ||
            reply.profilesRevision !== e.profilesRevision
        )
            return;
        return verifyResumePage(
            value,
            source,
            e.instanceId,
            e.scope,
            etag,
            limit
        );
    }
    async take(selected: () => UserData | undefined, signal: AbortSignal) {
        if (this.claimed) return;
        this.claimed = true;
        const initial = selected();
        const owner = initial && userDataOwner(initial);
        const owns = () => {
            const data = selected();
            const e = this.started.eligibility;
            return (
                !!data &&
                !!owner &&
                userDataOwner(data) === owner &&
                !signal.aborted &&
                this.owns() &&
                activityReadEnabled(data) &&
                !!data.library &&
                validContext({ ...this.started, library: data.library }) &&
                userDataScope(data) === e.scope &&
                data.activityReadConsent?.generation === e.consentGeneration &&
                sameVerifiedSyncConnection(
                    data.library,
                    this.started.library
                ) &&
                sameActivitySource(data, this.started.source)
            );
        };
        if (!owns()) {
            this.discard();
            return;
        }
        const cancel = () => this.discard();
        signal.addEventListener('abort', cancel);
        try {
            const page = await this.pending;
            if (!page || !owns()) return;
            // The account can change on the server while the picker is open.
            // A request from before selection cannot prove the source is current.
            const etag = await readResumeSourceEtag(
                this.client,
                this.started.source,
                this.controller.signal,
                false
            );
            return owns() && page.etag === etag
                ? { ...page, artwork: new Map(this.posters) }
                : undefined;
        } catch {
            return undefined;
        } finally {
            signal.removeEventListener('abort', cancel);
        }
    }
}
