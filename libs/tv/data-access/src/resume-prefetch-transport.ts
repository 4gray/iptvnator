import {
    ACTIVITY_RESUME_PREVIEW_MAX_LIMIT,
    assertActivityToken,
} from '@iptvnator/shared/interfaces/activity-sync';
import {
    DEFAULT_PROFILE_ID,
    isProfileId,
} from '@iptvnator/shared/interfaces/profiles';
import {
    identity,
    type LibrarySettings,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import {
    ActivityResumeLibrary,
    readResumeSourceEtag,
    verifyResumePage,
    type ResumePreviewPage,
    type ResumeArtworkContinuation,
    type ResumeSourceReader,
} from './activity-resume-preview';
import { activityReadEnabled, sameActivitySource } from './activity-projection';
import { sameVerifiedSyncConnection } from './server-profile-sync';
import { userDataOwner, userDataScope } from './profile-runtime-owner';
import type { ResumePrefetchEligibility } from './resume-prefetch-eligibility';
import { validResumePrefetchGrant } from './resume-prefetch-grant';
import {
    warmResumePrefetchArtwork,
    ResumeArtworkMemory,
} from './resume-prefetch-artwork';
import type { ServerCatalogueLibrary } from './server-catalogue-library';
import { resumePrefetchTrace } from './resume-prefetch-trace';
import { catalogueArtworkEnabled } from './catalogue-artwork';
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
        a.source.searchBrowsing === b.source.searchBrowsing &&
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
    private artworkComplete = false;
    private ownsArtwork = () => this.owns();
    private artworkListener?: () => void;
    constructor(
        private readonly started: ResumePrefetchContext,
        private readonly current: () => ResumePrefetchContext | undefined,
        limit: number,
        private readonly client: PrefetchClient = new ResumePrefetchLibrary(
            started.library.url,
            started.library.token,
            started.library.instanceId,
            started.library.access
        ),
        private readonly artworkMemory?: ResumeArtworkMemory
    ) {
        this.pending = this.load(client, limit)
            .catch(() => {
                resumePrefetchTrace('transport-failed');
                return undefined;
            })
            .then((page) => {
                this.finished = true;
                if (page)
                    resumePrefetchTrace('transport-page', page.entries.length);
                return page;
            });
        this.artworkReady = this.pending.then(async (page) => {
            await this.warmArtwork(page);
            this.artworkComplete = true;
            this.artworkListener?.();
            if (page && this.owns())
                resumePrefetchTrace(
                    'artwork-ready',
                    page.entries.length,
                    this.posters.size
                );
        });
    }
    discard() {
        this.controller.abort();
        this.posters.clear();
        this.artworkListener = undefined;
    }
    private async warmArtwork(page: ResumePreviewPage | undefined) {
        const { client } = this;
        if (
            !page ||
            !this.ownsArtwork() ||
            !catalogueArtworkEnabled() ||
            !client.supportsWarmArtwork ||
            !client.catalogue
        )
            return;
        const cached = this.artworkMemory?.forPage(
            this.artworkKey(page),
            page,
            this.started.source,
            () => this.ownsArtwork()
        );
        if (cached) this.addPosters(cached);
        await warmResumePrefetchArtwork(
            page,
            this.started.source,
            {
                supportsWarmArtwork: client.supportsWarmArtwork.bind(client),
                catalogue: client.catalogue.bind(client),
            },
            this.controller.signal,
            () => this.ownsArtwork(),
            (posters) => {
                this.addPosters(posters);
                this.artworkMemory?.rememberReferences(
                    this.artworkKey(page),
                    page,
                    this.started.source,
                    this.posters,
                    () => this.ownsArtwork()
                );
            },
            cached
        );
    }
    private addPosters(posters: ReadonlyMap<string, string>) {
        if (!this.ownsArtwork()) return;
        for (const [id, url] of posters) this.posters.set(id, url);
        this.artworkListener?.();
    }
    private continuation(
        page: ResumePreviewPage
    ): ResumeArtworkContinuation | undefined {
        if (this.artworkComplete) return;
        const key = this.artworkKey(page);
        const ids = page.entries.map(({ address: { content } }) =>
            content.kind === 'episode'
                ? identity(this.started.source, 'series', content.seriesId)
                : identity(this.started.source, 'movie', content.id)
        );
        return {
            done: this.artworkReady,
            subscribe: (publish) => {
                const emit = () => {
                    if (!this.ownsArtwork() || !catalogueArtworkEnabled())
                        return;
                    const posters = new Map(this.posters);
                    this.artworkMemory?.remember(key, posters);
                    const pending = new Set(
                        this.artworkComplete
                            ? []
                            : ids.filter((id) => !posters.has(id))
                    );
                    publish(posters, pending);
                };
                this.artworkListener = emit;
                emit();
                return () => {
                    if (this.artworkListener === emit)
                        this.artworkListener = undefined;
                };
            },
        };
    }
    private artworkKey(page: ResumePreviewPage) {
        const { eligibility: e, source } = this.started;
        return JSON.stringify([
            e.profileId,
            e.profilesRevision,
            e.scope,
            e.instanceId,
            e.libraryUrl,
            e.ownerBinding,
            e.consentGeneration,
            e.grantGeneration,
            e.prefetchGeneration,
            source.id,
            source.libraryId,
            page.etag,
            page.incarnation,
        ]);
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
        if (this.owns()) resumePrefetchTrace('source-verified');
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
    async take(
        selected: () => UserData | undefined,
        signal: AbortSignal
    ): Promise<ResumePreviewPage | undefined> {
        if (this.claimed) return;
        this.claimed = true;
        const { source, eligibility: e, library } = this.started;
        const initial = selected();
        const owner = initial && userDataOwner(initial);
        const owns = () => {
            const data = selected();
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
                sameVerifiedSyncConnection(data.library, library) &&
                sameActivitySource(data, source)
            );
        };
        if (!owns()) {
            this.discard();
            return;
        }
        this.ownsArtwork = () =>
            owns() &&
            selected()?.sources.find((s) => s.id === source.id)
                ?.searchBrowsing === 'server';
        const cancel = () => this.discard();
        signal.addEventListener('abort', cancel);
        try {
            const page = await this.pending;
            if (!page || !owns()) return;
            // The account can change on the server while the picker is open.
            // A request from before selection cannot prove the source is current.
            const etag = await readResumeSourceEtag(
                this.client,
                source,
                this.controller.signal,
                false
            );
            if (!owns() || page.etag !== etag) {
                this.discard();
                return;
            }
            if (!catalogueArtworkEnabled() || !this.ownsArtwork()) return page;
            this.artworkMemory?.remember(this.artworkKey(page), this.posters);
            return {
                ...page,
                artwork: new Map(this.posters),
                artworkContinuation: this.continuation(page),
            };
        } catch {
            this.discard();
            return undefined;
        } finally {
            if (this.artworkComplete || !owns())
                signal.removeEventListener('abort', cancel);
            else
                void this.artworkReady.finally(() =>
                    signal.removeEventListener('abort', cancel)
                );
        }
    }
}
