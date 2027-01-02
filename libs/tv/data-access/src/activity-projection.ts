import { libraryCredentialKey } from './cloudflare-access-session';
import { createRandomId } from '@iptvnator/shared/interfaces';
import {
    activityAddressKey,
    activityResumeRecency,
    assertActivityToken,
} from '@iptvnator/shared/interfaces/activity-sync';
import {
    identity,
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

import {
    knownActivityMedia,
    knownActivityEpisode,
    type ResolvedActivityEpisodes,
} from './activity-episode-identity';

export interface ActivitySnapshot {
    started: UserData;
    sources: {
        source: Source;
        entries: ActivityEntry[];
        artwork?: ReadonlyMap<string, string>;
        artworkIncarnation?: string;
        resolvedEpisodes?: ResolvedActivityEpisodes;
    }[];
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
        libraryCredentialKey(current.library) ===
            libraryCredentialKey(started.library) &&
        current.library?.instanceId === started.library?.instanceId &&
        current.library?.url === started.library?.url &&
        userDataScope(current) === userDataScope(started)
    );
}
/** Routine repository commits can clone sources. Retire a read only when its
 * linked account or actual provider route changes, never on object identity. */
export function activitySourceSetKey(sources: Source[]) {
    return JSON.stringify(
        sources
            .filter(
                (source) => source.libraryId && source.provider === 'xtream'
            )
            .map((source) => [
                source.id,
                source.libraryId,
                source.provider,
                source.url,
                source.username,
                source.password,
                source.userAgent,
                source.referrer,
                source.origin,
                source.searchBrowsing,
            ])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    );
}

export function sameActivitySource(data: UserData, source: Source) {
    return data.sources.some(
        (s) =>
            s.id === source.id &&
            s.libraryId === source.libraryId &&
            sameLibrarySource(s, source) &&
            s.password === source.password &&
            s.userAgent === source.userAgent &&
            s.referrer === source.referrer &&
            s.origin === source.origin
    );
}

function mediaForActivity(
    source: Source,
    entry: ActivityEntry,
    known: ReturnType<typeof knownActivityMedia>,
    resolvedEpisodes?: ResolvedActivityEpisodes
): Media | undefined {
    const content = entry.address.content;
    const meta = entry.state.positionMetadata;
    if (content.provider !== 'xtream') return;
    if (content.kind === 'vod') {
        const id = identity(source, 'movie', content.id);
        return (
            known.media.get(id) ?? {
                id,
                kind: 'movie',
                sourceId: source.id,
                providerId: content.id,
                title: meta?.title || 'Movie',
                raw: {},
            }
        );
    }
    return (
        knownActivityEpisode(source, entry, known) ??
        resolvedEpisodes?.get(activityAddressKey(entry.address))?.item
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
export function activityChangedAt(entry: ActivityEntry) {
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
    const updated = activityResumeRecency(entry.state);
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
    const known = knownActivityMedia(data);
    const positions = { ...data.positions };
    let changed = false;
    for (const { source, entries, resolvedEpisodes } of snapshot.sources) {
        if (!sameActivitySource(data, source)) continue;
        for (const entry of entries) {
            if (
                entry.address.scope !== userDataScope(data) ||
                entry.address.instanceId !== data.library?.instanceId ||
                entry.address.sourceId !== source.libraryId ||
                entry.address.content.provider !== source.provider
            )
                continue;
            const item = mediaForActivity(
                source,
                entry,
                known,
                resolvedEpisodes
            );
            if (!item) continue;
            const local = data.positions[item.id];
            const remoteTime = activityChangedAt(entry);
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
