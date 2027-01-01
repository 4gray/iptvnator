import {
    libraryCredentialKey,
    ServerCatalogueLibrary,
    verifyCatalogueSource,
    sameLibrarySource,
} from '@iptvnator/tv/data-access';
import { useEffect, useState } from 'preact/hooks';
import { asName, TvSelect } from '@iptvnator/tv/ui';
import type { Source, LibrarySettings } from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

export function BrowsingSettings({ tv }: { tv: TvModel }) {
    const [sourceId, setSourceId] = useState(
        tv.data.activeId || tv.data.sources[0]?.id || ''
    );
    useEffect(() => {
        if (!tv.data.sources.some((s) => s.id === sourceId))
            setSourceId(tv.data.activeId || tv.data.sources[0]?.id || '');
    }, [tv.data.sources, tv.data.activeId, sourceId]);
    const source = tv.data.sources.find((s) => s.id === sourceId);
    const persisted = source?.searchBrowsing === 'server' ? 'server' : 'tv';
    const [mode, setMode] = useState(persisted);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    useEffect(() => setMode(persisted), [sourceId, persisted]);
    const library = tv.data.library;
    const available = useServerCatalogueAvailability(library, source);
    const save = async (event: SubmitEvent) => {
        event.preventDefault();
        if (!source || (mode === 'server' && !available)) return;
        setSaving(true);
        setSaved(false);
        try {
            if (mode === 'server' && library)
                await verifyCatalogueSource(
                    new ServerCatalogueLibrary(
                        library.url,
                        library.token,
                        library.instanceId,
                        library.access
                    ),
                    source,
                    new AbortController().signal
                );
            let applied = false;
            await tv.update((data) => {
                const current = data.sources.find((s) => s.id === sourceId);
                if (
                    !current ||
                    current.libraryId !== source.libraryId ||
                    !sameLibrarySource(current, source) ||
                    current.password !== source.password ||
                    data.library?.instanceId !== library?.instanceId ||
                    data.library?.url !== library?.url ||
                    libraryCredentialKey(data.library) !==
                        libraryCredentialKey(library)
                )
                    return data;
                applied = true;
                return {
                    ...data,
                    sources: data.sources.map((s) =>
                        s === current
                            ? {
                                  ...s,
                                  searchBrowsing:
                                      mode === 'server' ? 'server' : 'tv',
                              }
                            : s
                    ),
                };
            });
            if (!applied) throw new Error('Source changed.');
            setSaved(true);
            tv.setError('');
        } catch {
            tv.setError(
                'Search and browsing could not be saved. Retry saving.'
            );
        } finally {
            setSaving(false);
        }
    };
    return (
        <form class="source-form" onSubmit={save}>
            <h2>Search and browsing</h2>
            <p class="muted">
                Choose where this source is searched and sorted.
            </p>
            {!source ? (
                <p>Add or select a source first.</p>
            ) : (
                <>
                    <label>
                        Source
                        <TvSelect
                            label="Source"
                            focusKey="settings:browsing:source"
                            value={sourceId}
                            options={tv.data.sources.map((s) => ({
                                value: s.id,
                                label: asName(s.name),
                            }))}
                            onChange={(next) => {
                                setSourceId(next);
                                setSaved(false);
                            }}
                        />
                    </label>
                    <label>
                        Search and browsing
                        <TvSelect
                            label="Search and browsing"
                            focusKey="settings:browsing:mode"
                            value={mode}
                            options={[
                                { value: 'tv', label: 'Use this TV' },
                                ...(available || persisted === 'server'
                                    ? [
                                          {
                                              value: 'server',
                                              label: 'Use my server',
                                          },
                                      ]
                                    : []),
                            ]}
                            onChange={(next) => {
                                setMode(next);
                                setSaved(false);
                            }}
                        />
                    </label>
                    <p class="muted">
                        {mode === 'server'
                            ? 'Loads titles as you browse. Recommended for older TVs. Your server must be reachable.'
                            : 'Downloads the catalogue to this TV for local browsing and search.'}
                    </p>
                    {!available && (
                        <p class="muted">
                            Use my server requires a compatible Xtream source
                            from your connected server library.
                        </p>
                    )}
                    <p class="muted">
                        Favorites and watch progress stay the same when you
                        switch.
                    </p>
                    <button
                        type="submit"
                        data-focus="settings:browsing:save"
                        disabled={saving || (mode === 'server' && !available)}
                    >
                        {saving ? 'Saving...' : 'Save'}
                    </button>
                    {saved && <p role="status">Saved.</p>}
                </>
            )}
        </form>
    );
}

function useServerCatalogueAvailability(
    library: LibrarySettings | undefined,
    source: Source | undefined
) {
    const [available, setAvailable] = useState(false);
    useEffect(() => {
        const abort = new AbortController();
        setAvailable(false);
        if (library && source?.libraryId && source.provider === 'xtream') {
            const client = new ServerCatalogueLibrary(
                library.url,
                library.token,
                library.instanceId,
                library.access
            );
            void verifyCatalogueSource(client, source, abort.signal).then(
                () => {
                    if (!abort.signal.aborted) setAvailable(true);
                },
                () => undefined
            );
        }
        return () => abort.abort();
    }, [
        library?.url,
        libraryCredentialKey(library),
        library?.instanceId,
        source,
    ]);
    return available;
}
