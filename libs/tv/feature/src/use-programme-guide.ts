import { useEffect, useRef, useState } from 'preact/hooks';
import {
    LatestRequest,
    Media,
    Program,
    ProviderClient,
} from '@iptvnator/tv/util';

type GuideResult = { programs: Program[]; error: string; updated: number };
const EMPTY: Program[] = [];
const unavailable =
    'Programme information is unavailable. Playback remains available.';

/** Selected channel only; scope is the client and connection generation. */
export function useProgrammeGuide(
    selected: Media | undefined,
    provider: { current?: ProviderClient },
    ready: number,
    epgEnabled: boolean
) {
    const client = provider.current;
    const key =
        selected?.kind === 'live' && epgEnabled && client && ready
            ? JSON.stringify([selected.sourceId, selected.id, ready])
            : '';
    const cache = useRef({
        client,
        ready,
        rows: new Map<string, GuideResult>(),
    });
    if (cache.current.client !== client || cache.current.ready !== ready)
        cache.current = { client, ready, rows: new Map() };
    const lane = useRef(new LatestRequest());
    const [, render] = useState(0);
    const previousKey = useRef('');
    // When re-entering an expired empty schedule, do not flash the old
    // empty result while its replacement is pending.
    if (previousKey.current !== key) {
        previousKey.current = key;
        const previous = cache.current.rows.get(key);
        if (
            previous &&
            !previous.programs.length &&
            Date.now() - previous.updated >= 60000
        )
            cache.current.rows.delete(key);
    }
    const cached = key ? cache.current.rows.get(key) : undefined;
    useEffect(() => {
        if (!key || !client || !selected) return;
        const rows = cache.current.rows;
        const previous = rows.get(key);
        if (previous && Date.now() - previous.updated < 60000) return;
        const request = lane.current.start();
        let deadline: ReturnType<typeof setTimeout>;
        const publish = (result: GuideResult) => {
            if (!lane.current.owns(request)) return;
            rows.delete(key);
            rows.set(key, result);
            while (rows.size > 40) rows.delete(Array.from(rows.keys())[0]);
            render((n) => n + 1);
        };
        const timer = setTimeout(() => {
            deadline = setTimeout(() => {
                publish({
                    programs: previous?.programs ?? [],
                    error: unavailable,
                    updated: Date.now(),
                });
                lane.current.cancel();
            }, 10000);
            void Promise.resolve()
                .then(() => client.epg(selected, request.signal))
                .then((programs) =>
                    publish({ programs, error: '', updated: Date.now() })
                )
                .catch(() =>
                    publish({
                        programs: previous?.programs ?? [],
                        error: unavailable,
                        updated: Date.now(),
                    })
                )
                .then(() => clearTimeout(deadline));
        }, 180);
        return () => {
            clearTimeout(timer);
            clearTimeout(deadline);
            lane.current.cancel();
        };
    }, [key, client]);
    return {
        epg: cached?.programs ?? EMPTY,
        epgError: cached?.error ?? '',
        epgLoading: epgEnabled && selected?.kind === 'live' && !cached,
    };
}
