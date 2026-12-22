import { createRandomId } from '@iptvnator/shared/interfaces';
import { assertActivityToken } from '@iptvnator/shared/interfaces/activity-sync';
import {
    identity,
    withSeriesContext,
    type ActivityReadConsent,
    type Media,
    type Progress,
    type Source,
    type UserData,
} from '@iptvnator/tv/util';
import { sameLibrarySource } from './library-sources';
import { backendUrl } from './backend';
import {
    userDataScope,
    userDataOwner,
    retainUserDataScope,
} from './profile-runtime-owner';
import type { ActivityEntry } from './server-activity';

export interface ActivitySnapshot {
    started: UserData;
    sources: { source: Source; entries: ActivityEntry[] }[];
}
export function createActivityReadConsent(
    data: UserData,
    write = false
): ActivityReadConsent {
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
export function activityReadEnabled(data: UserData) {
    const consent = data.activityReadConsent;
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
export function activityWriteEnabled(data: UserData) {
    if (
        !activityReadEnabled(data) ||
        data.activityReadConsent?.mode !== 'write'
    )
        return false;
    try {
        assertActivityToken(data.activityDeviceId!);
        const contexts = data.activityReadConsent.contexts;
        if (contexts !== undefined) {
            if (!Array.isArray(contexts) || contexts.length > 1000)
                return false;
            for (const context of contexts) {
                assertActivityToken(context.localId);
                assertActivityToken(context.sourceId);
                assertActivityToken(context.sourceIncarnation);
            }
        }
        return true;
    } catch {
        return false;
    }
}
export function serverActivityMode(
    data: UserData
): 'local' | 'server' | 'write' {
    return activityWriteEnabled(data)
        ? 'write'
        : activityReadEnabled(data)
          ? 'server'
          : 'local';
}
export function sameActivityView(current: UserData, started: UserData) {
    return (
        activityReadEnabled(current) &&
        activityReadEnabled(started) &&
        userDataOwner(current) === userDataOwner(started) &&
        current.activityReadConsent!.generation ===
            started.activityReadConsent?.generation &&
        current.library?.token === started.library?.token &&
        current.library?.instanceId === started.library?.instanceId &&
        current.library?.url === started.library?.url &&
        userDataScope(current) === userDataScope(started)
    );
}
export function sameActivitySource(data: UserData, source: Source) {
    return data.sources.some(
        (s) =>
            s.id === source.id &&
            s.libraryId === source.libraryId &&
            sameLibrarySource(s, source) &&
            s.password === source.password
    );
}

function knownMedia(data: UserData): Map<string, Media> {
    const known = new Map<string, Media>();
    for (const item of [
        ...data.favorites,
        ...data.history.map((p) => p.item),
        ...Object.values(data.positions).map((p) => p.item),
    ]) {
        known.set(item.id, item);
        if (item.parentSeries)
            known.set(item.parentSeries.id, item.parentSeries);
    }
    return known;
}
function mediaForActivity(
    source: Source,
    entry: ActivityEntry,
    known: Map<string, Media>
): Media | undefined {
    const content = entry.address.content;
    const meta = entry.state.positionMetadata;
    if (content.provider !== 'xtream') return;
    if (content.kind === 'vod') {
        const id = identity(source, 'movie', content.id);
        return (
            known.get(id) ?? {
                id,
                kind: 'movie',
                sourceId: source.id,
                providerId: content.id,
                title: meta?.title || 'Movie',
                raw: {},
            }
        );
    }
    const parentId = identity(source, 'series', content.seriesId);
    const parent = known.get(parentId);
    const matches = Array.from(known.values()).filter(
        (m) =>
            m.kind === 'episode' &&
            m.parentId === parentId &&
            m.providerId === content.id
    );
    if (matches.length === 1) return withSeriesContext(matches[0], parent);
    if (
        matches.length > 1 ||
        meta?.seasonNumber === undefined ||
        meta.episodeNumber === undefined
    )
        return;
    const season = meta.seasonNumber,
        episode = meta.episodeNumber;
    const id = identity(
        source,
        'episode',
        content.seriesId + ':' + season + ':' + content.id
    );
    const fallbackParent: Media = parent ?? {
        id: parentId,
        sourceId: source.id,
        providerId: content.seriesId,
        kind: 'series',
        title: 'Series',
        raw: {},
    };
    return withSeriesContext(
        {
            id,
            sourceId: source.id,
            providerId: content.id,
            kind: 'episode',
            parentId,
            season,
            episode,
            title: meta.title || 'Episode ' + episode,
            raw: {},
        },
        fallbackParent
    );
}
function changedSince(local: Progress, started?: Progress) {
    return (
        local !== started &&
        (local.updated !== started?.updated ||
            local.revision !== started?.revision ||
            local.activityLocalModifiedAt !==
                started?.activityLocalModifiedAt ||
            local.seconds !== started?.seconds ||
            local.watched !== started?.watched ||
            local.reset !== started?.reset)
    );
}
function localWins(
    local: Progress | undefined,
    started: Progress | undefined,
    remoteTime: number
) {
    if (!local) return false;
    if (changedSince(local, started)) return true;
    if (
        local.activityLocalModifiedAt === undefined &&
        (local.revision ?? 0) > 0 &&
        (local.watched !== undefined || local.reset)
    )
        return true;
    return (
        !Number.isFinite(remoteTime) ||
        Math.max(
            local.updated,
            local.activityLocalModifiedAt ?? 0,
            local.watchedUpdated ?? 0
        ) >= remoteTime
    );
}
/** A delayed checkpoint/import may arrive after a newer local play. Manual
 * remote watch/reset decisions instead use their actual server commit time. */
function changedAt(entry: ActivityEntry) {
    const state = entry.state;
    const applied = Date.parse(state.updatedAt ?? '');
    const played = Date.parse(state.positionMetadata?.playedAt ?? '');
    if (
        state.owner === null &&
        (state.watchedOrigin === 'manual' || !state.resume)
    )
        return applied;
    if (!Number.isFinite(played)) return applied;
    return Number.isFinite(applied) ? Math.min(played, applied) : played;
}
function activityProgress(
    item: Media,
    entry: ActivityEntry,
    local?: Progress
): Progress {
    const resume = entry.state.resume;
    const updated = Date.parse(
        entry.state.positionMetadata?.playedAt ?? entry.state.updatedAt ?? ''
    );
    return {
        item,
        updated: Number.isFinite(updated) ? updated : 0,
        seconds: resume?.positionSeconds ?? 0,
        duration: resume?.durationSeconds ?? 0,
        watched: entry.state.watched,
        reset: !entry.state.watched && !resume,
        revision: local?.revision ?? 0,
        activityRemote: true,
    };
}

/** Read-only in-memory overlay. No remote entry is ever committed to local positions or history. */
export function projectServerActivity(
    data: UserData,
    snapshot?: ActivitySnapshot
): UserData {
    if (!snapshot || !sameActivityView(data, snapshot.started)) return data;
    const known = knownMedia(data);
    const positions = { ...data.positions };
    let changed = false;
    for (const { source, entries } of snapshot.sources) {
        if (!sameActivitySource(data, source)) continue;
        for (const entry of entries) {
            if (
                entry.address.scope !== userDataScope(data) ||
                entry.address.instanceId !== data.library?.instanceId ||
                entry.address.sourceId !== source.libraryId ||
                entry.address.content.provider !== source.provider
            )
                continue;
            const item = mediaForActivity(source, entry, known);
            if (!item) continue;
            const local = data.positions[item.id];
            const remoteTime = changedAt(entry);
            if (
                localWins(
                    local,
                    snapshot.started.positions[item.id],
                    remoteTime
                )
            )
                continue;
            positions[item.id] = activityProgress(item, entry, local);
            changed = true;
        }
    }
    return changed ? retainUserDataScope(data, { ...data, positions }) : data;
}
