import { useEffect, useRef, useState } from 'preact/hooks';
import {
    catalogueArtworkEnabled,
    sameActivityView,
    sameActivitySource,
    validResumePrefetchGrant,
    type ActivitySnapshot,
    type ResumePreviewPage,
} from '@iptvnator/tv/data-access';
import type { Source, UserData } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';

type Row = {
    started: UserData;
    source: Source;
    incarnation: string;
    posters: ReadonlyMap<string, string>;
    pending: ReadonlySet<string>;
};

export function currentResumeArtwork(
    data: UserData,
    started: UserData,
    source: Source
) {
    if (
        !catalogueArtworkEnabled() ||
        source.searchBrowsing !== 'server' ||
        data.sources.find((s) => s.id === source.id)?.searchBrowsing !==
            'server' ||
        !sameActivityView(data, started) ||
        !sameActivitySource(data, source)
    )
        return false;
    const grant = validResumePrefetchGrant(data.library);
    return (
        !!grant &&
        grant.generation ===
            validResumePrefetchGrant(started.library)?.generation
    );
}

/** Artwork outlives the compact activity lane, but never the verified selected owner. */
export function useSelectedResumeArtwork(
    user: ReturnType<typeof useUserData>,
    snapshot?: ActivitySnapshot
) {
    const [rows, setRows] = useState(new Map<string, Row>());
    const latest = useRef(user);
    latest.current = user;
    const listeners = useRef(new Map<string, () => void>());
    useEffect(
        () => () => {
            for (const cancel of listeners.current.values()) cancel();
            listeners.current.clear();
        },
        []
    );
    function register(source: Source, page: ResumePreviewPage) {
        const continuation = page.artworkContinuation;
        if (!continuation || !user.ownsView()) return;
        const started = user.repo.current!.data;
        const owns = () =>
            !user.viewSignal.aborted &&
            latest.current.ownsView() &&
            currentResumeArtwork(
                latest.current.repo.current!.data,
                started,
                source
            );
        if (!owns()) return;
        listeners.current.get(source.id)?.();
        const publish = (
            posters: ReadonlyMap<string, string>,
            pending: ReadonlySet<string>
        ) => {
            if (!owns()) return;
            setRows((previous) =>
                new Map(previous).set(source.id, {
                    started,
                    source,
                    incarnation: page.incarnation,
                    posters,
                    pending,
                })
            );
        };
        const cancel = continuation.subscribe(publish);
        listeners.current.set(source.id, cancel);
        void continuation.done.finally(() => {
            if (listeners.current.get(source.id) !== cancel) return;
            cancel();
            listeners.current.delete(source.id);
            if (owns())
                setRows((previous) => {
                    const row = previous.get(source.id);
                    if (!row) return previous;
                    return new Map(previous).set(source.id, {
                        ...row,
                        pending: new Set(),
                    });
                });
        });
    }
    const posters = new Map<string, string>();
    const pending = new Set<string>();
    for (const row of rows.values()) {
        if (
            !user.ownsView() ||
            !currentResumeArtwork(user.data, row.started, row.source)
        )
            continue;
        const current = snapshot?.sources.find(
            ({ source }) => source.id === row.source.id
        );
        if (
            current?.entries.some(
                ({ address }) => address.sourceIncarnation !== row.incarnation
            )
        )
            continue;
        for (const [id, url] of row.posters) posters.set(id, url);
        for (const id of row.pending) pending.add(id);
    }
    return { register, posters, pending };
}
