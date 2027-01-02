import { useMemo, useRef, useState } from 'preact/hooks';
import {
    activityResumePreviews,
    carryVerifiedResumeMappings,
    findActivityPreview,
    filterResumeEntries,
    observeActivityEpisodes,
    knownActivityEpisode,
    knownActivityMedia,
    projectServerActivity,
    resolveActivityEpisodes,
    loggedProviderGateway,
    sameActivityView,
    type ActivitySnapshot,
} from '@iptvnator/tv/data-access';
import type { Media, UserData } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';
import {
    currentResumeArtwork,
    useSelectedResumeArtwork,
} from './use-selected-resume-artwork';

/** Volatile presentation and explicitly requested exact episode resolution. */
export function useActivitySnapshot(user: ReturnType<typeof useUserData>) {
    const [fullSnapshot, setSnapshot] = useState<ActivitySnapshot>();
    const [fullSettled, setFullSettled] = useState(false);
    const [earlySnapshot, setEarlySnapshot] = useState<ActivitySnapshot>();
    const latestEarly = useRef<ActivitySnapshot>();
    const artworkPreview = useRef<ActivitySnapshot>();
    const latestSnapshot = useRef<ActivitySnapshot>();
    const loadedEpisodes = useRef<Media[]>([]);
    const current = () => user.repo.current!.data;
    const replace = (value?: ActivitySnapshot) => {
        setFullSettled(true);
        // A periodic read may have started before playback verified an
        // episode. Keep the current mapping, never its older progress.
        const withMappings = carryVerifiedResumeMappings(
            current(),
            value,
            latestSnapshot.current ?? latestEarly.current
        );
        latestEarly.current = undefined;
        setEarlySnapshot(undefined);
        const next = observeActivityEpisodes(
            current(),
            withMappings,
            loadedEpisodes.current
        );
        latestSnapshot.current = next;
        setSnapshot(next);
    };

    const clear = () => {
        replace(undefined);
        setFullSettled(false);
    };

    const replacePreview = (value?: ActivitySnapshot) => {
        const next = observeActivityEpisodes(
            current(),
            carryVerifiedResumeMappings(current(), value, latestEarly.current),
            loadedEpisodes.current
        );
        latestEarly.current = next;
        if (next && user.ownsView())
            artworkPreview.current = compactArtwork(next);
        setEarlySnapshot(next);
    };
    const display = (data: UserData, early?: ActivitySnapshot) =>
        early && {
            ...early,
            sources: early.sources.map((row) => ({
                ...row,
                entries: filterResumeEntries(data, row.source, row.entries),
            })),
        };
    const snapshot = useMemo(
        () => fullSnapshot ?? display(user.data, earlySnapshot),
        [fullSnapshot, earlySnapshot, user.data]
    );
    const artworkLane = useSelectedResumeArtwork(user, snapshot);
    const displayLatest = (data: UserData) =>
        latestSnapshot.current ?? display(data, latestEarly.current);
    const projection = (data: UserData) =>
        projectServerActivity(data, displayLatest(data));
    const observeEpisodes = (episodes: Media[]) => {
        loadedEpisodes.current = episodes;
        const before = latestSnapshot.current ?? latestEarly.current;
        const next = observeActivityEpisodes(current(), before, episodes);
        if (user.ownsView() && next !== before)
            (latestSnapshot.current ? replace : replacePreview)(next);
    };
    async function resolvePreview(
        item: Media,
        signal: AbortSignal
    ): Promise<Media> {
        const started = current();
        const snapshot = displayLatest(started);
        const match = findActivityPreview(started, snapshot, item);
        const owns = () =>
            user.ownsView() &&
            !signal.aborted &&
            sameActivityView(current(), started);
        if (!match || !owns()) throw new Error('Remote episode unavailable.');
        const { source } = match.row;
        const key = item.activityPreviewKey!;
        const known = knownActivityEpisode(
            source,
            match.entry,
            knownActivityMedia(started)
        );
        const resolved =
            known ??
            (
                await resolveActivityEpisodes(
                    source,
                    [match.entry],
                    started,
                    loggedProviderGateway(started, source),
                    signal,
                    owns,
                    { remaining: 1 }
                )
            ).resolved.get(key)?.item;
        const latest = displayLatest(current());
        const verified = findActivityPreview(current(), latest, item);
        if (
            !resolved ||
            !latest ||
            !verified ||
            !owns() ||
            verified.entry.state.revision !== match.entry.state.revision ||
            verified.entry.state.generation !== match.entry.state.generation
        )
            throw new Error('Remote episode unavailable.');
        const mappings = new Map(verified.row.resolvedEpisodes);
        const canonical = { ...resolved, raw: {} };
        mappings.set(key, { item: canonical, checkedAt: Date.now() });
        (latestSnapshot.current ? replace : replacePreview)({
            ...latest,
            sources: latest.sources.map((row) =>
                row === verified.row
                    ? { ...row, resolvedEpisodes: mappings }
                    : row
            ),
        });
        return canonical;
    }

    return {
        snapshot,
        fullSnapshot,
        fullSettled,
        clear,
        previewSettled: earlySnapshot !== undefined,
        prefetchedArtwork: new Map([
            ...selectedArtwork(user.data, artworkPreview.current, snapshot),
            ...artworkLane.posters,
        ]),
        prefetchedArtworkPending: artworkLane.pending,
        registerArtwork: artworkLane.register,
        replacePreview,
        latestSnapshot,
        replace,
        projection,
        observeEpisodes,
        resolvePreview,
        previewResumes: useMemo(
            () => activityResumePreviews(user.data, snapshot),
            [user.data, snapshot]
        ),
    };
}

function compactArtwork(snapshot: ActivitySnapshot): ActivitySnapshot {
    return {
        started: snapshot.started,
        sources: snapshot.sources
            .filter((row) => row.artwork?.size)
            .map(({ source, artwork, artworkIncarnation }) => ({
                source,
                artwork,
                artworkIncarnation,
                entries: [],
            })),
    };
}
export function selectedArtwork(
    data: UserData,
    preview?: ActivitySnapshot,
    snapshot?: ActivitySnapshot
) {
    const posters = new Map<string, string>();
    for (const candidate of [preview, snapshot]) {
        if (!candidate) continue;
        for (const row of candidate.sources) {
            if (
                !row.artwork?.size ||
                !currentResumeArtwork(data, candidate.started, row.source)
            )
                continue;
            const currentRow = snapshot?.sources.find(
                (source) => source.source.id === row.source.id
            );
            const incarnation = row.artworkIncarnation;
            // A new authoritative source incarnation must not reuse the prior preview artwork.
            if (
                candidate !== snapshot &&
                currentRow &&
                incarnation &&
                currentRow.entries.some(
                    ({ address }) => address.sourceIncarnation !== incarnation
                )
            )
                continue;
            for (const [id, url] of row.artwork) posters.set(id, url);
        }
    }
    return posters;
}
