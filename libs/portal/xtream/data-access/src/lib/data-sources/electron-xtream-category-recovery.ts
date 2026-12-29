import type { Injector } from '@angular/core';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import type {
    SourceDefinition,
    SourceServerResponse,
    XtreamCategory,
} from '@iptvnator/shared/interfaces';
import type {
    DatabaseService,
    loadCategorySelectionRuntime,
} from '@iptvnator/services';
import type {
    XtreamApiService,
    XtreamCredentials,
} from '../services/xtream-api.service';
import type {
    DbCategoryType,
    XtreamCategoryFromDb,
    XtreamPlaylistData,
} from './xtream-data-source.interface';

// The store supplies JSON API credentials, with a trimmed User-Agent and
// no playback headers. Verify the complete stored source separately.
function sameApiAccount(
    credentials: XtreamCredentials,
    local: XtreamCredentials
) {
    return (
        credentials.serverUrl === local.serverUrl &&
        credentials.username === local.username &&
        credentials.password === local.password &&
        (credentials.userAgent?.trim() || '') ===
            (local.userAgent?.trim() || '')
    );
}

function categorySourceIdentity(item: Partial<XtreamCredentials>): string {
    return JSON.stringify([
        item.serverUrl,
        item.username,
        item.password ?? '',
        item.userAgent ?? '',
        item.origin ?? '',
        item.referrer ?? '',
    ]);
}
function verifiedCategorySourceEtag(
    response: SourceServerResponse,
    sourceId: string,
    local: XtreamCredentials
): string | undefined {
    const source = response.body as SourceDefinition | undefined;
    return response.status === 200 &&
        response.etag &&
        source?.id === sourceId &&
        source.kind === 'xtream' &&
        categorySourceIdentity(source) === categorySourceIdentity(local)
        ? response.etag
        : undefined;
}
function sameCategorySelectionOwner(
    a: CategorySelectionSnapshot | undefined,
    b: CategorySelectionSnapshot
): boolean {
    return (
        !!a &&
        a.address.instanceId === b.address.instanceId &&
        a.address.sourceIncarnation === b.address.sourceIncarnation &&
        a.address.scope === b.address.scope
    );
}

function categoryRecoveryUnavailable(
    rows: XtreamCategoryFromDb[],
    refreshRawIdentity: boolean
): XtreamCategoryFromDb[] {
    if (refreshRawIdentity)
        throw new Error('Linked category source unavailable');
    return rows;
}
function freshCategoryWitnessRows(
    playlistId: string,
    type: DbCategoryType,
    remote: XtreamCategory[]
): XtreamCategoryFromDb[] {
    if (!Array.isArray(remote))
        throw new Error('Category inventory unavailable');
    return remote.map((row, index) => {
        // Match the retained SQLite raw-evidence fence, not its lossy legacy parser.
        const raw = row?.category_id;
        if (
            (typeof raw !== 'string' && typeof raw !== 'number') ||
            !/^\d{1,128}$/.test(String(raw)) ||
            !Number.isSafeInteger(Number(raw)) ||
            typeof row.category_name !== 'string'
        )
            throw new Error('Provider category identity is unavailable');
        return {
            id: -index - 1,
            playlist_id: playlistId,
            type,
            name: row.category_name,
            xtream_id: Number(raw),
            rawCategoryId: String(raw),
            hidden: false,
            locked: false,
        };
    });
}

/** Old caches discarded leading zeros and collapsed IDs. Recover only from a
 * fresh, stable linked source/account; DB merges evidence only. */
export async function recoverRawCategoryIds(
    deps: {
        injector: Injector;
        db: DatabaseService;
        api: XtreamApiService;
        sessionId?: string;
        getPlaylist: (playlistId: string) => Promise<XtreamPlaylistData | null>;
    },
    runtime: NonNullable<
        Awaited<ReturnType<typeof loadCategorySelectionRuntime>>
    >,
    playlistId: string,
    type: DbCategoryType,
    rows: XtreamCategoryFromDb[],
    credentials: XtreamCredentials | undefined,
    refreshRawIdentity: boolean,
    requireScope: () => void
): Promise<XtreamCategoryFromDb[]> {
    const client = runtime.categorySelectionClientFor(deps.injector);
    if (!client?.mayRequireSelection(playlistId))
        return categoryRecoveryUnavailable(rows, refreshRawIdentity);
    const target = {
        sourceId: playlistId,
        provider: 'xtream' as const,
        section: type === 'movies' ? ('movie' as const) : type,
    };
    const snapshot = await client.read(target, true);
    requireScope();
    if (!snapshot) return categoryRecoveryUnavailable(rows, refreshRawIdentity);
    const local = await deps.getPlaylist(playlistId);
    requireScope();
    if (!local) throw new Error('Linked source is unavailable');
    if (credentials && !sameApiAccount(credentials, local))
        throw new Error('Linked source account changed');
    const source = await runtime.requestSourceServer({
        operation: 'get',
        id: playlistId,
    });
    requireScope();
    const etag = verifiedCategorySourceEtag(source, playlistId, local);
    if (!etag) throw new Error('Linked source account could not be verified');
    const remote = await deps.api.getCategories(
        local,
        type === 'movies' ? 'vod' : type,
        { sessionId: deps.sessionId }
    );
    requireScope();
    const current = await deps.getPlaylist(playlistId);
    const latest = await client.read(target, true);
    const reread = await runtime.requestSourceServer({
        operation: 'get',
        id: playlistId,
    });
    requireScope();
    if (
        !current ||
        categorySourceIdentity(current) !== categorySourceIdentity(local) ||
        verifiedCategorySourceEtag(reread, playlistId, local) !== etag ||
        !sameCategorySelectionOwner(latest, snapshot)
    )
        throw new Error('Linked category source changed');
    // Explicit standalone import needs the actual current provider inventory;
    // never persist this temporary identity evidence.
    if (refreshRawIdentity)
        return freshCategoryWitnessRows(playlistId, type, remote);
    if (!Array.isArray(remote) || !remote.length) return rows;
    await deps.db.recoverXtreamCategoryIds(
        playlistId,
        remote,
        type,
        snapshot.address.instanceId
    );
    requireScope();
    const recovered = await deps.db.getAllXtreamCategories(playlistId, type);
    requireScope();
    return recovered;
}
