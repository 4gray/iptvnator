import {
    activityAddressKey,
    assertActivityToken,
    parseActivityAddress,
    type ActivityListResponse,
    type ActivitySourceContext,
    type ActivityState,
} from '@iptvnator/shared/interfaces/activity-sync';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { Source } from '@iptvnator/tv/util';
import { sameLibrarySource } from './library-sources';
import type { ServerLibrary } from './library';

export type ActivityEntry = ActivityListResponse['entries'][number];
export const MAX_ACTIVITY_ENTRIES = 10000;
export const ACTIVITY_PAGE_SIZE = 100;
// Permit half-full server pages and one empty terminal page, but bound requests
// independently of entry count.
export const MAX_ACTIVITY_PAGES =
    2 * Math.ceil(MAX_ACTIVITY_ENTRIES / ACTIVITY_PAGE_SIZE) + 1;
const integer = (value: unknown): value is number =>
    Number.isSafeInteger(value) && Number(value) >= 0;
const timestamp = (value: unknown) =>
    typeof value === 'string' &&
    value.length <= 27 &&
    Number.isFinite(Date.parse(value));

function validMetadata(meta: ActivityState['positionMetadata']) {
    return (
        meta === undefined ||
        (!!meta &&
            integer(meta.contentXtreamId) &&
            [meta.seriesXtreamId, meta.seasonNumber, meta.episodeNumber].every(
                (n) => n === undefined || integer(n)
            ) &&
            (meta.title === undefined ||
                (typeof meta.title === 'string' && meta.title.length <= 512)) &&
            (meta.playedAt === undefined || timestamp(meta.playedAt)))
    );
}
export function validateActivityState(state: ActivityState) {
    if (
        !state ||
        !integer(state.revision) ||
        !integer(state.generation) ||
        typeof state.watched !== 'boolean' ||
        ![null, 'manual', 'automatic', 'legacy-unknown'].includes(
            state.watchedOrigin
        ) ||
        state.watched !== (state.watchedOrigin !== null) ||
        (state.updatedAt !== undefined && !timestamp(state.updatedAt)) ||
        !validMetadata(state.positionMetadata)
    )
        throw new Error('Invalid activity state.');
    const resume = state.resume;
    if (
        resume !== null &&
        (!resume ||
            !integer(resume.positionSeconds) ||
            (resume.durationSeconds !== undefined &&
                (!integer(resume.durationSeconds) || !resume.durationSeconds)))
    ) {
        throw new Error('Invalid activity resume.');
    }
    if (state.owner !== null) {
        if (!state.owner || !integer(state.owner.sequence))
            throw new Error('Invalid activity owner.');
        assertActivityToken(state.owner.deviceId);
        assertActivityToken(state.owner.sessionId);
    }
}
export function verifyActivityContext(
    value: unknown,
    source: Source
): ActivitySourceContext {
    const context = value as ActivitySourceContext;
    if (
        !context ||
        context.sourceId !== source.libraryId ||
        context.provider !== source.provider
    )
        throw new Error('Activity source changed.');
    assertActivityToken(context.sourceIncarnation);
    return context;
}
export function verifyActivityEntry(
    entry: ActivityEntry,
    scope: PersonalScope,
    instanceId: string,
    context: ActivitySourceContext
): ActivityEntry {
    const address = parseActivityAddress(entry.address);
    if (
        address.instanceId !== instanceId ||
        address.scope !== scope ||
        address.sourceId !== context.sourceId ||
        address.sourceIncarnation !== context.sourceIncarnation ||
        address.content.provider !== context.provider
    )
        throw new Error('Activity scope mismatch.');
    validateActivityState(entry.state);
    return { address, state: entry.state };
}

function validateActivityCursor(
    cursor: string | undefined,
    entries: number,
    seen: Set<string>
) {
    if (cursor === undefined) return;
    if (
        entries === 0 ||
        typeof cursor !== 'string' ||
        !cursor ||
        cursor.length > 65536 ||
        seen.has(cursor)
    )
        throw new Error('Invalid activity cursor.');
    seen.add(cursor);
}

/** Current upstream activity protocol, independently verified from favorite/history incarnations. */
export async function readServerActivity(
    client: Pick<
        ServerLibrary,
        | 'supportsActivity'
        | 'activityContext'
        | 'activitySource'
        | 'activityPage'
    >,
    source: Source,
    instanceId: string,
    scope: PersonalScope,
    signal: AbortSignal
): Promise<ActivityEntry[]> {
    if (!source.libraryId || source.provider !== 'xtream')
        throw new Error('Unsupported activity source.');
    if (!(await client.supportsActivity(signal)))
        throw new Error('Server activity is unavailable.');
    const check = () => {
        if (signal.aborted) throw new Error('Activity read cancelled.');
    };
    const context = verifyActivityContext(
        await client.activityContext(source.libraryId, signal),
        source
    );
    const remote = await client.activitySource(source.libraryId, signal, true);
    if (
        remote.libraryId !== source.libraryId ||
        !sameLibrarySource(source, remote) ||
        remote.password !== source.password
    )
        throw new Error('Activity source changed.');
    const entries: ActivityEntry[] = [];
    const cursors = new Set<string>();
    const addresses = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
        check();
        if (++pages > MAX_ACTIVITY_PAGES)
            throw new Error('Activity page limit exceeded.');
        const page = (await client.activityPage(
            source.libraryId,
            scope,
            signal,
            cursor
        )) as ActivityListResponse;
        check();
        if (
            !Array.isArray(page?.entries) ||
            page.entries.length > ACTIVITY_PAGE_SIZE ||
            entries.length + page.entries.length > MAX_ACTIVITY_ENTRIES
        )
            throw new Error('Invalid activity list.');
        for (const raw of page.entries) {
            const entry = verifyActivityEntry(raw, scope, instanceId, context);
            const key = activityAddressKey(entry.address);
            if (addresses.has(key))
                throw new Error('Duplicate activity address.');
            addresses.add(key);
            entries.push(entry);
        }
        cursor = page.cursor;
        validateActivityCursor(cursor, page.entries.length, cursors);
    } while (cursor);
    // A replacement between account verification and the last page is not a valid snapshot.
    const final = verifyActivityContext(
        await client.activityContext(source.libraryId, signal),
        source
    );
    check();
    if (final.sourceIncarnation !== context.sourceIncarnation)
        throw new Error('Activity source changed.');
    return entries;
}
