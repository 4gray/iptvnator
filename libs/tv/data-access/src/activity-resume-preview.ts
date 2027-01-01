import {
    ACTIVITY_RESUME_PREVIEW_CAPABILITY,
    ACTIVITY_RESUME_PREVIEW_MAX_LIMIT,
    activityAddressKey,
    type ActivityResumePreviewResponse,
    type ActivityLocalStore,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import { identity, type Source, type UserData } from '@iptvnator/tv/util';
import { ServerCatalogueLibrary } from './server-catalogue-library';
import { LibraryError } from './library-error';
import type { ResumeSourceWarmup } from './resume-source-warmup';
import { sameLibrarySource } from './library-sources';
import {
    MAX_ACTIVITY_ENTRIES,
    verifyActivityContext,
    verifyActivityEntry,
    type ActivityEntry,
} from './server-activity';
import { activityReadEnabled, sameActivitySource } from './activity-projection';

export class ActivityResumeLibrary extends ServerCatalogueLibrary {
    supportsResumePreview(signal: AbortSignal) {
        return this.canUseNativeTransport()
            ? Promise.resolve(true)
            : this.supports(ACTIVITY_RESUME_PREVIEW_CAPABILITY, signal);
    }
    async resumePreview(
        source: Source,
        etag: string,
        scope: PersonalScope,
        limit: number,
        signal: AbortSignal,
        cursor?: string
    ) {
        if (!(await this.supportsResumePreview(signal)))
            throw new Error('Resume preview unavailable.');
        const query = new URLSearchParams();
        query.set('scope', scope);
        query.set('limit', String(limit));
        if (cursor) query.set('cursor', cursor);
        return this.profileRequest(
            '/activity/sources/' +
                encodeURIComponent(source.libraryId!) +
                '/resume-preview?' +
                query,
            signal,
            { headers: { 'If-Match': etag } }
        );
    }
}

export interface ResumePreviewPage {
    etag: string;
    revision: string;
    incarnation: string;
    entries: ActivityEntry[];
    artwork?: ReadonlyMap<string, string>;
    artworkContinuation?: ResumeArtworkContinuation;
    cursor?: string;
}

/** Only a successfully selected owner may subscribe to this volatile page's ongoing artwork. */
export interface ResumeArtworkContinuation {
    done: Promise<void>;
    subscribe(
        publish: (
            posters: ReadonlyMap<string, string>,
            pending: ReadonlySet<string>
        ) => void
    ): () => void;
}

function group(entry: ActivityEntry) {
    const content = entry.address.content;
    return JSON.stringify([
        content.kind,
        content.kind === 'episode' ? content.seriesId : content.id,
    ]);
}

function invalidResumeCursor(
    raw: ActivityResumePreviewResponse,
    previous?: ResumePreviewPage
) {
    return (
        raw.cursor !== undefined &&
        (typeof raw.cursor !== 'string' ||
            !/^[A-Za-z0-9_-]{1,512}$/.test(raw.cursor) ||
            raw.cursor === previous?.cursor ||
            !raw.entries.length)
    );
}
export function verifyResumePage(
    value: unknown,
    source: Source,
    instanceId: string,
    scope: PersonalScope,
    etag: string,
    limit: number,
    previous?: ResumePreviewPage
): ResumePreviewPage {
    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > ACTIVITY_RESUME_PREVIEW_MAX_LIMIT
    )
        throw new Error('Invalid resume page demand.');
    const raw = value as ActivityResumePreviewResponse;
    if (
        !raw ||
        raw.instanceId !== instanceId ||
        raw.scope !== scope ||
        raw.sourceEtag !== etag ||
        typeof raw.revision !== 'string' ||
        !/^[a-f0-9]{64}$/.test(raw.revision) ||
        !Array.isArray(raw.entries) ||
        raw.entries.length > limit ||
        invalidResumeCursor(raw, previous)
    )
        throw new Error('Invalid resume preview.');
    const context = verifyActivityContext(raw.context, source);
    if (
        previous &&
        (raw.revision !== previous.revision ||
            context.sourceIncarnation !== previous.incarnation ||
            etag !== previous.etag)
    )
        throw new Error('Resume preview changed.');
    const entries = raw.entries.map((entry) =>
        verifyActivityEntry(entry, scope, instanceId, context)
    );
    const combined = [...(previous?.entries ?? []), ...entries];
    if (combined.length > MAX_ACTIVITY_ENTRIES)
        throw new Error(
            'Resume preview exceeds existing activity safety budget.'
        );
    verifyResumeEntries(combined);
    return {
        etag,
        revision: raw.revision,
        incarnation: context.sourceIncarnation,
        entries: combined,
        artwork: previousArtwork(previous),
        cursor: raw.cursor,
    };
}

function previousArtwork(previous?: ResumePreviewPage) {
    return previous?.artwork;
}
function verifyResumeEntries(combined: ActivityEntry[]) {
    if (
        combined.some(
            (entry) =>
                entry.state.watched ||
                !(entry.state.resume?.positionSeconds ?? 0)
        ) ||
        new Set(combined.map(group)).size !== combined.length ||
        new Set(combined.map(({ address }) => activityAddressKey(address)))
            .size !== combined.length
    )
        throw new Error('Invalid resume selection.');
}

export interface ResumeSourceReader {
    catalogueSource(
        sourceId: string,
        signal: AbortSignal,
        coalesceRead?: boolean
    ): Promise<{ source: Source; etag: string }>;
}
export async function readResumeSourceEtag(
    client: ResumeSourceReader,
    source: Source,
    signal: AbortSignal
) {
    if (signal.aborted) throw new Error('Resume preview cancelled.');
    const remote = await client.catalogueSource(
        source.libraryId!,
        signal,
        true
    );
    if (
        signal.aborted ||
        remote.source.libraryId !== source.libraryId ||
        !sameLibrarySource(source, remote.source) ||
        remote.source.password !== source.password ||
        remote.source.userAgent !== source.userAgent ||
        remote.source.referrer !== source.referrer ||
        remote.source.origin !== source.origin ||
        !/^"[\x21\x23-\x7e]{1,510}"$/.test(remote.etag)
    )
        throw new Error('Resume source changed.');
    return remote.etag;
}

/** Exact source document before first page; later cursor remains fenced by ETag/revision.
 * A warmed ETag is nonpersonal metadata, not an authorization decision. Native
 * identity/capability preflight and server current If-Match still run normally. */
export async function readResumePage(
    client: ResumeSourceReader & {
        supportsResumePreview: ActivityResumeLibrary['supportsResumePreview'];
        resumePreview: ActivityResumeLibrary['resumePreview'];
    },
    source: Source,
    instanceId: string,
    scope: PersonalScope,
    limit: number,
    signal: AbortSignal,
    previous?: ResumePreviewPage,
    warm?: { source: ResumeSourceWarmup; current: () => UserData }
) {
    if (signal.aborted) throw new Error('Resume preview cancelled.');
    if (
        !previous &&
        (!(await client.supportsResumePreview(signal)) || signal.aborted)
    )
        throw new Error('Resume preview unavailable.');
    const warmed =
        !previous && warm
            ? await warm.source.take(warm.current, source, signal)
            : undefined;
    let etag =
        previous?.etag ??
        warmed ??
        (await readResumeSourceEtag(client, source, signal));
    const request = async () => {
        if (signal.aborted) throw new Error('Resume preview cancelled.');
        const value = await client.resumePreview(
            source,
            etag,
            scope,
            limit,
            signal,
            previous?.cursor
        );
        if (signal.aborted) throw new Error('Resume preview cancelled.');
        return verifyResumePage(
            value,
            source,
            instanceId,
            scope,
            etag,
            limit,
            previous
        );
    };
    try {
        return await request();
    } catch (error) {
        // Only a positively known stale source revision may retry the normal
        // selected-source read. Authorization, mismatched replies and cancellation never retry.
        if (
            !warmed ||
            !warm?.source.canRetry(warm.current(), source, scope, signal) ||
            signal.aborted ||
            !(error instanceof LibraryError) ||
            error.status !== 412
        )
            throw error;
        etag = await readResumeSourceEtag(client, source, signal);
        return request();
    }
}

/** Do not let fast previews supersede durable pending commands, conflicts or
 * newer local watch/reset decisions, including a different episode in a series. */
export async function visibleResumeEntries(
    data: UserData,
    source: Source,
    page: ResumePreviewPage,
    store?: Pick<ActivityLocalStore, 'entries'>
): Promise<ActivityEntry[]> {
    if (!activityReadEnabled(data) || !sameActivitySource(data, source))
        return [];
    const local = store ? await store.entries(source.libraryId!) : [];
    const blocked = new Set(
        local
            .filter(
                ({ address, record }) =>
                    address.instanceId === data.library?.instanceId &&
                    address.scope === data.activityReadConsent?.scope &&
                    address.sourceId === source.libraryId &&
                    address.sourceIncarnation === page.incarnation &&
                    (record.pending.some(
                        (intent) =>
                            intent.consentGeneration ===
                                data.activityReadConsent?.generation &&
                            activityAddressKey(intent.address) ===
                                activityAddressKey(address)
                    ) ||
                        record.conflict)
            )
            .map(({ address, record }) =>
                group({ address, state: record.state })
            )
    );
    return filterResumeEntries(
        data,
        source,
        page.entries.filter((entry) => !blocked.has(group(entry)))
    );
}
export function filterResumeEntries(
    data: UserData,
    source: Source,
    entries: ActivityEntry[]
) {
    if (!activityReadEnabled(data) || !sameActivitySource(data, source))
        return [];
    const positions = [...Object.values(data.positions), ...data.history];
    return entries.filter((entry) => {
        const content = entry.address.content;
        const itemId = identity(
            source,
            content.kind === 'episode' ? 'series' : 'movie',
            content.kind === 'episode' ? content.seriesId : content.id
        );
        const remoteTime = Date.parse(
            entry.state.positionMetadata?.playedAt ??
                entry.state.updatedAt ??
                ''
        );
        return !positions.some(
            (p) =>
                p.item.sourceId === source.id &&
                (content.kind === 'episode'
                    ? p.item.parentId === itemId
                    : p.item.id === itemId) &&
                (!Number.isFinite(remoteTime) ||
                    Math.max(
                        p.updated,
                        p.activityLocalModifiedAt ?? 0,
                        p.watchedUpdated ?? 0
                    ) >= remoteTime ||
                    ((p.revision ?? 0) > 0 &&
                        p.activityLocalModifiedAt === undefined &&
                        (p.watched !== undefined || p.reset)))
        );
    });
}
