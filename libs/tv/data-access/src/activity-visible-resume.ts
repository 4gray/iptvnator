import {
    activityAddressKey,
    activityResumeRecency,
} from '@iptvnator/shared/interfaces/activity-sync';
import {
    identity,
    type Media,
    type Progress,
    type UserData,
} from '@iptvnator/tv/util';
import {
    sameActivityView,
    sameActivitySource,
    type ActivitySnapshot,
} from './activity-projection';
import {
    knownActivityEpisode,
    currentEpisodeMappings,
    knownActivityMedia,
    mapLoadedActivityEpisodes,
} from './activity-episode-identity';
import type { ActivityEntry } from './server-activity';
import { filterResumeEntries } from './activity-resume-preview';
import { userDataScope } from './profile-runtime-owner';
import type { Source } from '@iptvnator/tv/util';

const previewId = (key: string) => 'activity-preview:' + key;
const updated = (entry: ActivityEntry) => activityResumeRecency(entry.state);
const resumable = (entry: ActivityEntry) =>
    !entry.state.watched && (entry.state.resume?.positionSeconds ?? 0) > 0;

function ownedEntry(data: UserData, source: Source, entry: ActivityEntry) {
    return (
        entry.address.instanceId === data.library?.instanceId &&
        entry.address.scope === userDataScope(data) &&
        entry.address.sourceId === source.libraryId &&
        entry.address.content.provider === source.provider
    );
}

function latestSeriesEntries(
    data: UserData,
    source: Source,
    entries: ActivityEntry[]
) {
    const latest = new Map<string, ActivityEntry>();
    for (const entry of entries) {
        const content = entry.address.content;
        if (
            !ownedEntry(data, source, entry) ||
            content.provider !== 'xtream' ||
            content.kind !== 'episode'
        )
            continue;
        const previous = latest.get(content.seriesId);
        if (!previous || updated(entry) > updated(previous))
            latest.set(content.seriesId, entry);
    }
    return latest.values();
}
function previewForEntry(
    source: Source,
    entry: ActivityEntry,
    known: ReturnType<typeof knownActivityMedia>,
    resolvedEpisodes: ActivitySnapshot['sources'][number]['resolvedEpisodes']
): Progress | undefined {
    const content = entry.address.content;
    const key = activityAddressKey(entry.address);
    const resume = entry.state.resume;
    if (
        content.provider !== 'xtream' ||
        content.kind !== 'episode' ||
        !resume ||
        !resumable(entry) ||
        knownActivityEpisode(source, entry, known) ||
        resolvedEpisodes?.has(key)
    )
        return;
    const metadata = entry.state.positionMetadata;
    const parentId = identity(source, 'series', content.seriesId);
    const parent = known.media.get(parentId);
    const item: Media = {
        id: previewId(key),
        activityPreviewKey: key,
        sourceId: source.id,
        providerId: content.id,
        kind: 'episode',
        title: metadata?.title || 'Episode',
        season: metadata?.seasonNumber,
        episode: metadata?.episodeNumber,
        parentId,
        seriesTitle: parent?.title || metadata?.title || 'Series',
        raw: {},
    };
    return {
        item,
        seconds: resume.positionSeconds,
        duration: resume.durationSeconds ?? 0,
        updated: updated(entry),
        watched: false,
        activityRemote: true,
    };
}
/** Compact display-only resume titles, latest per series; viewport owns rendering.
 * Separate display IDs cannot be confused with provider playback identity.
 * No result enters local or projected canonical positions. */
export function activityResumePreviews(
    data: UserData,
    snapshot?: ActivitySnapshot
): Progress[] {
    if (!snapshot || !sameActivityView(data, snapshot.started)) return [];
    const known = knownActivityMedia(data);
    const previews: Progress[] = [];
    for (const { source, entries, resolvedEpisodes } of snapshot.sources) {
        if (!sameActivitySource(data, source)) continue;
        for (const entry of filterResumeEntries(
            data,
            source,
            Array.from(latestSeriesEntries(data, source, entries))
        )) {
            const preview = previewForEntry(
                source,
                entry,
                known,
                resolvedEpisodes
            );
            if (preview) previews.push(preview);
        }
    }
    return previews.sort((a, b) => b.updated - a.updated);
}

/** Only the current consent-owned snapshot may resolve an exact display ref. */
export function findActivityPreview(
    data: UserData,
    snapshot: ActivitySnapshot | undefined,
    item: Media
) {
    const key = item.activityPreviewKey;
    if (
        !snapshot ||
        !key ||
        item.id !== previewId(key) ||
        !sameActivityView(data, snapshot.started)
    )
        return;
    for (const row of snapshot.sources) {
        const { source, entries } = row;
        if (source.id !== item.sourceId || !sameActivitySource(data, source))
            continue;
        const entry = entries.find(
            (candidate) =>
                ownedEntry(data, source, candidate) &&
                activityAddressKey(candidate.address) === key
        );
        const content = entry?.address.content;
        if (
            entry &&
            content?.provider === 'xtream' &&
            content.kind === 'episode' &&
            content.id === item.providerId &&
            item.parentId === identity(source, 'series', content.seriesId) &&
            resumable(entry) &&
            filterResumeEntries(data, source, [entry]).length === 1
        )
            return { row, entry };
    }
}

/** Project watched/progress for an exact series list already loaded by the user. */
export function observeActivityEpisodes(
    data: UserData,
    snapshot: ActivitySnapshot | undefined,
    episodes: Media[]
) {
    if (
        !snapshot ||
        !episodes.length ||
        !sameActivityView(data, snapshot.started)
    )
        return snapshot;
    let changed = false;
    const sources = snapshot.sources.map((row) => {
        if (!sameActivitySource(data, row.source)) return row;
        const next = mapLoadedActivityEpisodes(
            row.source,
            row.entries.filter((entry) => ownedEntry(data, row.source, entry)),
            episodes,
            row.resolvedEpisodes
        );
        if (next === row.resolvedEpisodes) return row;
        changed = true;
        return { ...row, resolvedEpisodes: next };
    });
    return changed ? { ...snapshot, sources } : snapshot;
}

/** A verified but not yet resolved watched/reset episode is still a later
 * series decision. Hide superseded Home candidates without fabricating media,
 * changing canonical positions, or masking a newer local decision. */
export function filterSupersededSeriesResumes(
    data: UserData,
    snapshot: ActivitySnapshot | undefined,
    candidates: Progress[]
): Progress[] {
    if (
        !candidates.length ||
        !snapshot ||
        !sameActivityView(data, snapshot.started)
    )
        return candidates;
    const known = knownActivityMedia(data);
    const barriers = new Map<string, number>();
    for (const { source, entries, resolvedEpisodes } of snapshot.sources) {
        if (!sameActivitySource(data, source)) continue;
        for (const entry of latestSeriesEntries(data, source, entries)) {
            const content = entry.address.content;
            if (
                content.provider !== 'xtream' ||
                content.kind !== 'episode' ||
                resumable(entry) ||
                knownActivityEpisode(source, entry, known) ||
                resolvedEpisodes?.has(activityAddressKey(entry.address))
            )
                continue;
            const parent = identity(source, 'series', content.seriesId);
            barriers.set(
                parent,
                Math.max(barriers.get(parent) ?? 0, updated(entry))
            );
        }
    }
    if (!barriers.size) return candidates;
    return candidates.filter((progress) => {
        if (progress.item.kind !== 'episode' || !progress.item.parentId)
            return true;
        const later = barriers.get(progress.item.parentId);
        const local = data.positions[progress.item.id] ?? progress;
        return (
            later === undefined ||
            later <=
                Math.max(
                    progress.updated,
                    local.updated,
                    local.activityLocalModifiedAt ?? 0,
                    local.watchedUpdated ?? 0
                ) ||
            (local.activityLocalModifiedAt === undefined &&
                (local.revision ?? 0) > 0 &&
                (local.watched !== undefined || local.reset))
        );
    });
}

/** The full refresh may finish after the selected display page has resolved an
 * exact playable episode. Preserve only already-verified canonical mappings
 * for entries present in the new full snapshot. The FULL entry's state remains
 * authoritative; no early state, stale scope or missing address is imported. */
export function carryVerifiedResumeMappings(
    data: UserData,
    full?: ActivitySnapshot,
    early?: ActivitySnapshot
): ActivitySnapshot | undefined {
    if (
        !full ||
        !early ||
        !sameActivityView(data, full.started) ||
        !sameActivityView(data, early.started)
    )
        return full;
    return {
        ...full,
        sources: full.sources.map((row) => {
            if (!sameActivitySource(data, row.source)) return row;
            const prior = early.sources.find((candidate) =>
                sameActivitySource(
                    { ...data, sources: [row.source] },
                    candidate.source
                )
            );
            if (!prior?.resolvedEpisodes?.size) return row;
            const entries = row.entries.filter((entry) =>
                ownedEntry(data, row.source, entry)
            );
            const retained = currentEpisodeMappings(
                entries,
                prior.resolvedEpisodes
            );
            if (!retained.size) return row;
            const mappings = new Map(row.resolvedEpisodes);
            for (const entry of entries) {
                const content = entry.address.content;
                const key = activityAddressKey(entry.address);
                const mapping = retained.get(key);
                if (
                    !mapping ||
                    mappings.has(key) ||
                    content.provider !== 'xtream' ||
                    content.kind !== 'episode' ||
                    mapping.item.kind !== 'episode' ||
                    mapping.item.sourceId !== row.source.id ||
                    mapping.item.providerId !== content.id ||
                    mapping.item.parentId !==
                        identity(row.source, 'series', content.seriesId)
                )
                    continue;
                mappings.set(key, mapping);
            }
            return { ...row, resolvedEpisodes: mappings };
        }),
    };
}
