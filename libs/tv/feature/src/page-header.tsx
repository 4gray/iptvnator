import type { ComponentChildren } from 'preact';
import { TvSelect } from '@iptvnator/tv/ui';
import { TvModel } from './use-tv';
import { FavoriteSources, favoritesFor } from './favorites';
import { useCatalogSync } from './use-catalog-sync';
export function PageHeader({
    tv,
    cancelOpening,
    children,
}: {
    tv: TvModel;
    cancelOpening: () => void;
    /** Page actions, placed between the title and the source picker. */
    children?: ComponentChildren;
}) {
    const view = tv.route.view;
    const sync = useCatalogSync(
        tv.guideClient,
        view,
        tv.route.kind,
        tv.reloadCatalog
    );
    const title = {
        movies: 'Movies',
        series: 'Series',
        favorites: 'Favorites',
        history: 'History',
        search: 'Find your next story.',
        live: 'Live television',
        sources: 'Sources',
        settings: 'Settings',
        home: '',
        detail: '',
        person: '',
    }[view];
    const count =
        view === 'favorites'
            ? favoritesFor(tv, tv.route.kind).length
            : ['movies', 'series', 'search', 'live'].includes(view)
              ? tv.catalog.total
              : undefined;
    // Settings renders its own header, with its phone setup as `children`.
    if (view === 'home' || (view === 'settings' && !children)) return null;
    return (
        <header class={`page-header${sync ? ' has-sync' : ''}`}>
            {view === 'detail' || view === 'person' ? (
                <button
                    data-focus={
                        view === 'person' ? 'person-back' : 'detail-back'
                    }
                    onClick={tv.back}
                >
                    ← Back
                </button>
            ) : (
                <div class="page-heading">
                    {title ? <h1>{title}</h1> : null}
                    {count !== undefined ? (
                        <span class="catalog-count">
                            {count}{' '}
                            {tv.route.kind === 'live' ? 'channel' : 'title'}
                            {count === 1 ? '' : 's'}
                        </span>
                    ) : null}
                </div>
            )}
            {sync ? (
                <div class={`catalog-sync${sync.failed ? ' failed' : ''}`}>
                    <div class="catalog-sync-text" role="status">
                        <span>{sync.updated}</span>
                        <span class="catalog-sync-state">{sync.status}</span>
                    </div>
                    <button
                        data-focus="catalog-update"
                        aria-disabled={sync.busy ? 'true' : undefined}
                        aria-busy={sync.busy ? 'true' : undefined}
                        onClick={sync.update}
                    >
                        Update now
                    </button>
                </div>
            ) : null}
            {children}
            {view === 'history' ? (
                <span class="home-scope">All sources</span>
            ) : view === 'favorites' ? (
                <FavoriteSources tv={tv} cancel={cancelOpening} />
            ) : (
                <TvSelect
                    label="Active source"
                    focusKey="source-picker"
                    value={tv.data.activeId}
                    placeholder="No source connected"
                    options={tv.data.sources.map((s) => ({
                        value: s.id,
                        label: `${s.name} · ${s.provider.toUpperCase()}`,
                    }))}
                    onChange={(value) => {
                        void tv.switchSource(value);
                    }}
                />
            )}
        </header>
    );
}
