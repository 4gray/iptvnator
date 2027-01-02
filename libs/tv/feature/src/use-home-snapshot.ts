import { useMemo, useState } from 'preact/hooks';
import {
    type CategoryProjections,
    type Kind,
    loadHomeCatalogues,
    type Media,
    type ProviderClient,
} from '@iptvnator/tv/util';
import {
    exceedsSizeLimit,
    isTransientLibraryError,
    ProviderRequestError,
    tvLibraryReadOptimizations,
} from '@iptvnator/tv/data-access';
import type { Route } from './navigation';

// A Stalker movie catalogue can include series. Replace the requested
// catalogue as a unit and keep provider order independent of arrival time.
type HomeSections = Record<Exclude<Kind, 'episode'>, Media[]>;
const EMPTY_HOME: HomeSections = { movie: [], series: [], live: [] };
export type SetHome = (
    update: (sections: HomeSections) => HomeSections
) => void;

function combineHome({ movie, series, live }: HomeSections) {
    return [...movie, ...series, ...live];
}

function transientHomeFailure(error: unknown) {
    if (isTransientLibraryError(error)) return true;
    // The gateway also uses 502 for a complete but malformed JSON response.
    return (
        error instanceof ProviderRequestError &&
        !error.tokenRejected &&
        !error.missingTarget &&
        !exceedsSizeLimit(error) &&
        error.code !== 'INVALID_REPLY' &&
        [502, 503, 504].includes(error.status)
    );
}

export async function loadHome(
    client: ProviderClient,
    signal: AbortSignal,
    selections: CategoryProjections,
    owns: () => boolean,
    progressive: boolean,
    setHome: SetHome
) {
    const publish = (kind: Kind, items: Media[]) => {
        if (progressive && owns())
            setHome((previous) => ({ ...previous, [kind]: items }));
    };
    const failures: unknown[] = [];
    const [movie, series, live] = await loadHomeCatalogues(
        client,
        signal,
        (kind) =>
            client
                .catalog(kind, '', 0, '', signal, undefined, selections[kind])
                .then((c) => {
                    const items = c.items.slice(0, 12);
                    publish(kind, items);
                    return items;
                })
                .catch((error) => {
                    failures.push(error);
                    if (!transientHomeFailure(error)) publish(kind, []);
                    return [];
                })
    );
    if (failures.length === 3)
        throw failures.every(exceedsSizeLimit)
            ? failures[0]
            : new Error('Catalog unavailable');
    if (!owns()) return;
    const sections = { movie, series, live };
    if (!progressive) setHome(() => sections);
    const hero = combineHome(sections).find((item) => item.kind === 'movie');
    if (hero) void enrichHomeHero(client, hero, signal, owns, setHome);
}

/** The home backdrop is optional and cannot block the rail or movie detail. */
async function enrichHomeHero(
    client: ProviderClient,
    hero: Media,
    signal: AbortSignal,
    owns: () => boolean,
    setHome: SetHome
) {
    try {
        const detail = await client.details(hero, signal);
        if (
            !owns() ||
            detail.id !== hero.id ||
            detail.sourceId !== hero.sourceId ||
            detail.providerId !== hero.providerId ||
            detail.kind !== hero.kind
        )
            return;
        const enrich = (item: Media) =>
            item === hero
                ? {
                      ...item,
                      ...detail,
                      poster: detail.poster || item.poster,
                      backdrop: detail.backdrop || item.backdrop,
                  }
                : item;
        setHome(({ movie, series, live }) => ({
            movie: movie.map(enrich),
            series: series.map(enrich),
            live: live.map(enrich),
        }));
    } catch {
        /* Optional home enhancement. */
    }
}

// Retain Home across detail/back only while the original library read
// optimization is enabled; both paths require the current profile/category key.
export function useHomeSnapshot(
    sourceId: string,
    ready: number,
    view: Route['view'],
    selectionKey: string,
    selectionReady: boolean,
    owner?: AbortSignal
) {
    const [retainHome] = useState(tvLibraryReadOptimizations);
    const key = JSON.stringify([
        sourceId,
        ready,
        retainHome ? null : view,
        selectionKey,
        selectionReady,
    ]);
    const [state, setState] = useState<{
        key: string;
        value: HomeSections;
        owner?: AbortSignal;
    }>({ key: '', value: EMPTY_HOME });
    const sections =
        state.key === key &&
        state.owner === owner &&
        !owner?.aborted &&
        selectionReady
            ? state.value
            : EMPTY_HOME;
    const home = useMemo(() => combineHome(sections), [sections]);
    const setHome: SetHome = (update) =>
        setState((previous) => ({
            key,
            owner,
            value: update(
                previous.key === key && previous.owner === owner
                    ? previous.value
                    : EMPTY_HOME
            ),
        }));
    return { key, retainHome, home, setHome };
}
