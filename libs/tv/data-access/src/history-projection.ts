import { libraryCredentialKey } from './cloudflare-access-session';
import { createRandomId } from '@iptvnator/shared/interfaces';
import { assertActivityToken } from '@iptvnator/shared/interfaces/activity-sync';
import {
    visibleHistory,
    type HistoryState,
} from '@iptvnator/shared/interfaces/history-sync';
import {
    type HistoryReadConsent,
    type Progress,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import { backendUrl } from './backend';
import { userDataScope, userDataOwner } from './profile-runtime-owner';
import { sameActivitySource } from './activity-projection';
import { resolveFavoriteMedia } from './favorites-refs';

export interface HistorySnapshot {
    started: UserData;
    sources: { source: Source; state: HistoryState }[];
}
export function createHistoryConsent(
    data: UserData,
    write = false
): HistoryReadConsent {
    if (!data.library) throw new Error('Connect the server library first.');
    assertActivityToken(data.library.instanceId);
    return {
        url: backendUrl(data.library.url),
        instanceId: data.library.instanceId,
        scope: userDataScope(data),
        generation: createRandomId(),
        ...(write ? { mode: 'write' as const } : {}),
    };
}
export function historyReadEnabled(data: UserData) {
    const consent = data.historyReadConsent;
    if (
        !data.library ||
        !consent ||
        consent.instanceId !== data.library.instanceId ||
        consent.scope !== userDataScope(data)
    )
        return false;
    try {
        assertActivityToken(consent.generation);
        assertActivityToken(consent.instanceId);
        return consent.url === backendUrl(data.library.url);
    } catch {
        return false;
    }
}
export function historyWriteEnabled(data: UserData) {
    if (!historyReadEnabled(data) || data.historyReadConsent?.mode !== 'write')
        return false;
    try {
        assertActivityToken(data.historyDeviceId!);
        const contexts = data.historyReadConsent.contexts;
        if (contexts !== undefined) {
            if (!Array.isArray(contexts) || contexts.length > 1000)
                return false;
            for (const entry of contexts) {
                assertActivityToken(entry.localId);
                assertActivityToken(entry.sourceId);
                assertActivityToken(entry.sourceIncarnation);
            }
        }
        return true;
    } catch {
        return false;
    }
}
export function serverHistoryMode(
    data: UserData
): 'local' | 'server' | 'write' {
    return historyWriteEnabled(data)
        ? 'write'
        : historyReadEnabled(data)
          ? 'server'
          : 'local';
}
export function sameHistoryOwner(a: UserData, b: UserData) {
    return (
        !!a.library &&
        a.library.url === b.library?.url &&
        a.library.instanceId === b.library.instanceId &&
        libraryCredentialKey(a.library) === libraryCredentialKey(b.library) &&
        userDataScope(a) === userDataScope(b) &&
        userDataOwner(a) === userDataOwner(b)
    );
}
export function sameHistoryView(a: UserData, b: UserData) {
    return (
        historyReadEnabled(a) &&
        historyReadEnabled(b) &&
        sameHistoryOwner(a, b) &&
        a.historyReadConsent!.generation === b.historyReadConsent!.generation
    );
}

/** History screen only. No remote item is ever added to raw history or positions. */
export function projectServerHistory(
    data: UserData,
    snapshot?: HistorySnapshot
): Progress[] {
    if (!snapshot || !sameHistoryView(data, snapshot.started))
        return data.history;
    const rows = new Map(data.history.map((row) => [row.item.id, row]));
    for (const { source, state } of snapshot.sources) {
        if (!sameActivitySource(data, source)) continue;
        for (const row of visibleHistory(state)) {
            if (row.reference.provider !== 'xtream' || !source.libraryId)
                continue;
            const title = row.snapshot?.title;
            const item = resolveFavoriteMedia(
                source,
                { content: row.reference },
                {
                    ...row.snapshot,
                    title:
                        title && !title.includes('://')
                            ? title
                            : row.reference.kind === 'series'
                              ? 'Series'
                              : row.reference.kind === 'movie'
                                ? 'Movie'
                                : 'Channel',
                }
            );
            if (!item) continue;
            const local = rows.get(item.id);
            if (local && local.updated >= row.viewedAt) continue;
            const position = data.positions[item.id] ?? local;
            rows.set(item.id, {
                ...(position ?? { seconds: 0, duration: 0 }),
                item: position?.item ?? item,
                updated: row.viewedAt,
            });
        }
    }
    return Array.from(rows.values()).sort((a, b) => b.updated - a.updated);
}
