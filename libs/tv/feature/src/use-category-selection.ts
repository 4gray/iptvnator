import { useEffect, useRef, useState } from 'preact/hooks';
import {
    categorySelectionFenceKey,
    compileCategorySelection,
    type CategorySelectionPatch,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import { CategorySelectionLibrary } from '@iptvnator/tv/data-access';
import type {
    CategoryProjections,
    Kind,
    Source,
    LibrarySettings,
} from '@iptvnator/tv/util';

type Section = CategorySelectionSnapshot['address']['section'];
type Snapshots = Partial<Record<Section, CategorySelectionSnapshot>>;
type State = {
    key: string;
    status: 'loading' | 'legacy' | 'ready' | 'blocked';
    snapshots: Snapshots;
    error?: string;
};
const sections = (source: Source): Section[] =>
    source.provider === 'm3u' ? ['live'] : ['live', 'movie', 'series'];

function compile(
    snapshot: CategorySelectionSnapshot,
    onConflict: (fence: string) => void
) {
    const allows = compileCategorySelection(snapshot);
    const restricted =
        !snapshot.baseline.defaultEnabled ||
        snapshot.baseline.choices.some(
            (choice) => !allows(choice.categoryId)
        ) ||
        !!snapshot.overrides?.choices.some(
            (choice) => !allows(choice.categoryId)
        );
    return {
        etag: snapshot.etag,
        fence: categorySelectionFenceKey(snapshot),
        scope: snapshot.address.scope,
        restricted,
        onConflict: () => onConflict(categorySelectionFenceKey(snapshot)),
        allows,
    };
}
function projections(
    snapshots: Snapshots,
    source: Source | undefined,
    onConflict: (fence: string) => void
): CategoryProjections {
    const result: CategoryProjections = {};
    for (const kind of ['live', 'movie', 'series'] as const) {
        const section = source?.provider === 'm3u' ? 'live' : kind;
        const snapshot = snapshots[section];
        if (snapshot) result[kind] = compile(snapshot, onConflict);
    }
    return result;
}

export function useCategorySelection(
    source: Source | undefined,
    library: LibrarySettings | undefined,
    scope: PersonalScope,
    connectionKey: string,
    owns: () => boolean,
    playing: boolean,
    browseView = ''
) {
    const linked = !!source?.libraryId && !!library;
    const key = useSelectionKey(source, library, scope, connectionKey);
    const [state, setState] = useState<State>({
        key: '',
        status: 'loading',
        snapshots: {},
    });
    const [revision, setRevision] = useState(0);
    const [saving, setSaving] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const request = useRef<AbortController>();
    const saveRequest = useRef<AbortController>();
    const current = useRef({ key, state, owns, playing });
    current.current = { key, state, owns, playing };
    const client = () =>
        new CategorySelectionLibrary(
            library!.url,
            library!.token,
            library!.instanceId,
            library!.access
        );
    const reload = () => {
        setRefreshing(true);
        setRevision((value) => value + 1);
    };
    const onConflict = useSelectionConflict(key, owns, reload);
    useSelectionRead({
        linked,
        source,
        library,
        scope,
        key,
        revision,
        request,
        current,
        client,
        setState,
        setRefreshing,
    });
    useSelectionRefresh(
        key,
        linked,
        () => !current.current.playing && !saveRequest.current,
        reload,
        browseView
    );
    useEffect(() => {
        setSaving(false);
        return () => {
            saveRequest.current?.abort();
            saveRequest.current = undefined;
        };
    }, [key]);
    const shown = stateForKey(state, key);
    const status = linked ? shown.status : 'legacy';
    async function save(
        section: Section,
        changes: CategorySelectionPatch['changes'],
        defaultEnabled?: boolean
    ) {
        const snapshot = shown.snapshots[section];
        if (
            !linked ||
            !source ||
            !snapshot ||
            !owns() ||
            status !== 'ready' ||
            refreshing ||
            saveRequest.current ||
            (!changes.length && defaultEnabled === undefined)
        )
            return false;
        // Explicit Save cancels racing reads; the compare-and-swap result owns the projection.
        request.current?.abort();
        const controller = new AbortController();
        saveRequest.current = controller;
        setSaving(true);
        const owned = () =>
            !controller.signal.aborted &&
            current.current.key === key &&
            current.current.owns();
        try {
            const next = await client().saveSelection(
                source,
                snapshot,
                changes,
                controller.signal,
                defaultEnabled
            );
            if (!owned()) return false;
            setState({
                key,
                status: 'ready',
                snapshots: { ...shown.snapshots, [section]: next },
            });
            return true;
        } catch {
            if (owned()) {
                setState({
                    ...shown,
                    error: 'Category changes were not confirmed. Refresh and review before retrying.',
                });
                reload();
            }
            return false;
        } finally {
            if (saveRequest.current === controller) {
                saveRequest.current = undefined;
                if (owned()) setSaving(false);
            }
        }
    }
    return {
        status,
        error: shown.error,
        snapshots: shown.snapshots,
        saving,
        refreshing,
        save,
        reload,
        scope,
        linked,
        supported: source?.provider !== 'stalker',
        key: Object.values(shown.snapshots)
            .map(categorySelectionFenceKey)
            .join('|'),
        projections: projections(shown.snapshots, source, onConflict),
        ready: status === 'ready' || status === 'legacy',
        sectionOf: (kind: Kind): Section =>
            source?.provider === 'm3u' || kind === 'episode' ? 'live' : kind,
    };
}
function useSelectionRead({
    linked,
    source,
    library,
    scope,
    key,
    revision,
    request,
    current,
    client,
    setState,
    setRefreshing,
}: {
    linked: boolean;
    source?: Source;
    library?: LibrarySettings;
    scope: PersonalScope;
    key: string;
    revision: number;
    request: { current?: AbortController };
    current: {
        current: {
            key: string;
            state: State;
            owns: () => boolean;
            playing: boolean;
        };
    };
    client: () => CategorySelectionLibrary;
    setState: (value: State | ((old: State) => State)) => void;
    setRefreshing: (value: boolean) => void;
}) {
    useEffect(() => {
        if (!linked || !source || !library) {
            setRefreshing(false);
            return;
        }
        setRefreshing(true);
        const controller = new AbortController();
        request.current = controller;
        const owned = () =>
            !controller.signal.aborted &&
            current.current.key === key &&
            current.current.owns();
        const known =
            current.current.state.key === key &&
            current.current.state.status === 'ready'
                ? current.current.state.snapshots
                : undefined;
        void readSelections(client(), source, scope, controller.signal, known)
            .then((snapshots) => {
                if (!owned()) return;
                if (snapshots) setState({ key, status: 'ready', snapshots });
                else setState((old) => unsupportedState(old, key));
            })
            .catch(() => {
                if (owned()) setState((old) => blockedState(old, key));
            })
            .finally(() => {
                if (owned() && request.current === controller)
                    setRefreshing(false);
            });
        return () => controller.abort();
    }, [key, revision, source?.m3uItems, linked]);
}

export type TvCategorySelection = ReturnType<typeof useCategorySelection>;

async function readSelections(
    server: CategorySelectionLibrary,
    source: Source,
    scope: PersonalScope,
    signal: AbortSignal,
    known?: Snapshots
): Promise<Snapshots | undefined> {
    if (!(await server.supportsSelection(signal))) return undefined;
    const previouslyVerified =
        known && Object.values(known)[0]?.address.sourceIncarnation;
    const before = previouslyVerified
        ? undefined
        : await server.verifySource(source, signal);
    // At most the three independent section snapshots. All still share the
    // validated source-incarnation and exact personal scope before publication.
    const entries = await Promise.all(
        sections(source).map(
            async (section) =>
                [
                    section,
                    await server.selection(source, section, scope, signal),
                ] as const
        )
    );
    const snapshots: Snapshots = {};
    for (const [section, snapshot] of entries) snapshots[section] = snapshot;
    const incarnations = new Set(
        Object.values(snapshots).map((s) => s.address.sourceIncarnation)
    );
    if (incarnations.size !== 1) throw new Error('Source changed.');
    const incarnation = Object.values(snapshots)[0]?.address.sourceIncarnation;
    // An unchanged verified source incarnation does not need to download the
    // entire linked M3U document again during every periodic preference read.
    if (previouslyVerified === incarnation) return snapshots;
    if (previouslyVerified)
        throw new Error('Source incarnation changed. Refresh the library.');
    if ((await server.verifySource(source, signal)) !== before)
        throw new Error('Source changed.');
    return snapshots;
}
function unsupportedState(old: State, key: string): State {
    const snapshots = old.key === key ? old.snapshots : {};
    const known = !!Object.keys(snapshots).length;
    return {
        key,
        status: known ? 'blocked' : 'legacy',
        snapshots,
        error: known
            ? 'Server no longer supports category selections.'
            : undefined,
    };
}
function blockedState(old: State, key: string): State {
    return {
        key,
        status: 'blocked',
        snapshots: old.key === key ? old.snapshots : {},
        error: 'Could not refresh category selections. Retry in Settings.',
    };
}

function useSelectionRefresh(
    key: string,
    linked: boolean,
    allowed: () => boolean,
    reload: () => void,
    browseView: string
) {
    const callbacks = useRef({ allowed, reload });
    callbacks.current = { allowed, reload };
    const previous = useRef({ key, browseView, at: Date.now() });
    useEffect(() => {
        const old = previous.current;
        const at = Date.now();
        if (old.key !== key) {
            previous.current = { key, browseView, at };
            return;
        }
        if (browseView !== old.browseView) {
            previous.current = { ...old, browseView };
            if (
                linked &&
                ['home', 'movies', 'series', 'live', 'settings'].includes(
                    browseView
                ) &&
                at - old.at >= 15000 &&
                callbacks.current.allowed() &&
                document.visibilityState !== 'hidden'
            ) {
                previous.current.at = at;
                callbacks.current.reload();
            }
        }
    }, [key, linked, browseView]);
    useEffect(() => {
        if (!linked) return;
        const refresh = () => {
            if (
                callbacks.current.allowed() &&
                document.visibilityState !== 'hidden'
            )
                callbacks.current.reload();
        };
        const timer = setInterval(refresh, 60_000);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [key, linked]);
}

function stateForKey(state: State, key: string): State {
    return state.key === key
        ? state
        : { key, status: 'loading', snapshots: {} };
}

function useSelectionKey(
    source: Source | undefined,
    library: LibrarySettings | undefined,
    scope: PersonalScope,
    connectionKey: string
) {
    const file = useRef({ items: source?.m3uItems, generation: 0 });
    if (file.current.items !== source?.m3uItems)
        file.current = {
            items: source?.m3uItems,
            generation: file.current.generation + 1,
        };
    return JSON.stringify([
        connectionKey,
        file.current.generation,
        source?.libraryId,
        library?.instanceId,
        library?.url,
        library?.token,
        scope,
    ]);
}

function useSelectionConflict(
    key: string,
    owns: () => boolean,
    reload: () => void
) {
    const context = useRef({ key, owns, reload, seen: new Set<string>() });
    if (context.current.key !== key)
        context.current = { key, owns, reload, seen: new Set<string>() };
    else Object.assign(context.current, { owns, reload });
    return (fence: string) => {
        const current = context.current;
        if (current.key !== key || !current.owns() || current.seen.has(fence))
            return;
        if (current.seen.size >= 32) current.seen.clear();
        current.seen.add(fence);
        current.reload();
    };
}
