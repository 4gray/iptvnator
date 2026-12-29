import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useSelectionDraft } from './use-category-selection-draft';
import type { Category, Kind, ProviderClient } from '@iptvnator/tv/util';
import type { TvCategorySelection } from './use-category-selection';

const PAGE = 25;
type Props = {
    selection: TvCategorySelection;
    client?: ProviderClient;
    m3u: boolean;
};
/** Lazily mount once during the Settings visit. The owning tabpanel is
 * hidden by Settings rather than unmounted on remote focus changes. */
export function CategorySelectionPanel({
    active,
    ...props
}: Props & { active: boolean }) {
    const visited = useRef(false);
    if (active) visited.current = true;
    return visited.current ? <CategorySelectionSettings {...props} /> : null;
}

export function CategorySelectionSettings(props: Props) {
    const { selection } = props;
    if (!selection.linked)
        return (
            <p>
                Link this source to your shared library to sync category
                selections.
            </p>
        );
    if (!selection.supported)
        return (
            <p>
                Category selection for Stalker will be available in a later
                update. Existing unrestricted browsing is unchanged. If
                selections are restrictive, manage or reset them on your
                desktop.
            </p>
        );
    if (selection.status === 'legacy')
        return (
            <p>Update your shared library server to use category selections.</p>
        );
    if (!selection.ready)
        return (
            <section>
                <p>{selection.error || 'Loading category selections.'}</p>
                <button
                    data-focus="categories:retry"
                    onClick={selection.reload}
                >
                    Retry
                </button>
            </section>
        );
    return <CategoryEditor {...props} />;
}

function useCategoryInventory(
    client: ProviderClient | undefined,
    kind: Kind,
    m3u: boolean
) {
    const [rows, setRows] = useState<Category[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        setRows([]);
        setError('');
        if (!client?.catalogCategories) return;
        const controller = new AbortController();
        setLoading(true);
        void client
            .catalogCategories(kind, controller.signal)
            .then((categories) => {
                if (!controller.signal.aborted)
                    setRows(
                        Array.from(
                            new Map(
                                categories
                                    .filter((r) => m3u || !!r.id)
                                    .map((r) => [r.id, r])
                            ).values()
                        )
                    );
            })
            .catch(() => {
                if (!controller.signal.aborted)
                    setError('Could not load source categories. Retry.');
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, [client, kind, revision, m3u]);
    return { rows, loading, error, reload: () => setRevision((n) => n + 1) };
}

function CategoryEditor({ selection, client, m3u }: Props) {
    const [kind, setKind] = useState<Kind>('live');
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(0);
    const list = useRef<HTMLDivElement>(null);
    const paging = useRef(false);
    const changePage = (next: number) => {
        paging.current = true;
        setPage(next);
    };
    useLayoutEffect(() => {
        if (!paging.current) return;
        paging.current = false;
        list.current?.querySelector('button')?.focus();
    }, [page]);
    const section = selection.sectionOf(kind);
    const snapshot = selection.snapshots[section];
    const inventory = useCategoryInventory(client, kind, m3u);
    const draft = useSelectionDraft(selection, snapshot, kind);
    const disabled =
        selection.status !== 'ready' || selection.saving || draft.changed;
    const shared = selection.scope === 'shared';
    const filtered = inventory.rows.filter((r) =>
        r.name.toLowerCase().includes(query.trim().toLowerCase())
    );
    const navigate = (next: Kind) => {
        if (draft.pending) {
            draft.setError(
                'Save or cancel your changes before switching sections.'
            );
            return;
        }
        setKind(next);
        setQuery('');
        setPage(0);
        draft.setError('');
    };
    if (!snapshot) return <p>Category selections unavailable.</p>;
    return (
        <section class="category-editor">
            <h2>Category selections</h2>
            <p>
                {shared
                    ? 'Source defaults used by every profile until it chooses otherwise.'
                    : 'Your profile choices. Reset restores the source default.'}
            </p>
            {!m3u && <SectionButtons kind={kind} navigate={navigate} />}
            {shared && <DefaultButtons draft={draft} disabled={disabled} />}
            <label>
                Find a category{' '}
                <input
                    data-focus="categories:search"
                    value={query}
                    onInput={(e) => {
                        setQuery(e.currentTarget.value);
                        setPage(0);
                    }}
                />
            </label>
            <CategoryActions
                onRefresh={() => {
                    selection.reload();
                    inventory.reload();
                }}
                selection={selection}
                draft={draft}
                disabled={disabled}
            />
            {(selection.error || inventory.error || draft.error) && (
                <p role="status">
                    {selection.error || inventory.error || draft.error}
                </p>
            )}
            <p class="muted">
                {inventory.loading
                    ? 'Loading categories.'
                    : filtered.length + ' categories'}
            </p>
            <div ref={list}>
                <CategoryRows
                    rows={filtered.slice(page * PAGE, (page + 1) * PAGE)}
                    draft={draft}
                    shared={shared}
                    disabled={disabled}
                />
            </div>
            {page > 0 && (
                <button
                    data-focus="categories:previous"
                    onClick={() => changePage(page - 1)}
                >
                    Previous categories
                </button>
            )}
            {(page + 1) * PAGE < filtered.length && (
                <button
                    data-focus="categories:next"
                    onClick={() => changePage(page + 1)}
                >
                    More categories
                </button>
            )}
        </section>
    );
}
function CategoryActions({
    selection,
    draft,
    disabled,
    onRefresh,
}: {
    onRefresh: () => void;
    selection: TvCategorySelection;
    draft: Draft;
    disabled: boolean;
}) {
    const refresh = useRef<HTMLButtonElement>(null);
    const save = useRef<HTMLButtonElement>(null);
    const restore = useRef(false);
    // Disabled controls drop native focus. Keep the remote in the editor
    // unless the viewer moved to another control while the write was pending.
    useEffect(() => {
        if (!restore.current || selection.saving || draft.changed) return;
        restore.current = false;
        if (document.activeElement === document.body)
            (draft.pending && !disabled ? save : refresh).current?.focus();
    }, [draft.pending, draft.changed, selection.saving, disabled]);
    return (
        <div class="category-actions">
            <button
                ref={save}
                class="primary"
                data-focus="categories:save"
                disabled={!draft.pending || disabled}
                onClick={() => {
                    restore.current = true;
                    void draft.save();
                }}
            >
                Save selections{draft.count ? ' (' + draft.count + ')' : ''}
            </button>
            <button
                data-focus="categories:cancel"
                disabled={!draft.pending || selection.saving}
                onClick={() => {
                    restore.current = true;
                    draft.cancel();
                }}
            >
                Cancel changes
            </button>
            <button
                ref={refresh}
                data-focus="categories:refresh"
                disabled={
                    selection.saving ||
                    (draft.pending && selection.status !== 'stale')
                }
                onClick={onRefresh}
            >
                Refresh
            </button>
        </div>
    );
}
function SectionButtons({
    kind,
    navigate,
}: {
    kind: Kind;
    navigate: (kind: Kind) => void;
}) {
    const sections = [
        ['live', 'Live TV'],
        ['movie', 'Movies'],
        ['series', 'Series'],
    ] as const;
    return (
        <div>
            {sections.map(([k, label]) => (
                <button
                    key={k}
                    data-focus={'categories:section:' + k}
                    aria-pressed={kind === k}
                    onClick={() => navigate(k)}
                >
                    {label}
                </button>
            ))}
        </div>
    );
}
type Draft = ReturnType<typeof useSelectionDraft>;
function DefaultButtons({
    draft,
    disabled,
}: {
    draft: Draft;
    disabled: boolean;
}) {
    return (
        <div>
            <p>
                New or unassigned categories:{' '}
                {draft.defaultEnabled ? 'Selected' : 'Not selected'}
            </p>
            <button
                data-focus="categories:default"
                disabled={disabled}
                onClick={draft.changeDefault}
            >
                Change default
            </button>
            <button
                data-focus="categories:none"
                disabled={disabled}
                onClick={() => draft.all(false)}
            >
                Deselect all categories
            </button>
            <button
                data-focus="categories:all"
                disabled={disabled}
                onClick={() => draft.all(true)}
            >
                Select all categories
            </button>
        </div>
    );
}
function CategoryRows({
    rows,
    draft,
    shared,
    disabled,
}: {
    rows: Category[];
    draft: Draft;
    shared: boolean;
    disabled: boolean;
}) {
    return (
        <div>
            {rows.map((row) => (
                <div class="category-choice" key={row.id}>
                    <button
                        data-focus={'category-selection:' + row.id}
                        aria-pressed={draft.effective(row.id)}
                        disabled={disabled}
                        onClick={() =>
                            draft.choose(row.id, !draft.effective(row.id))
                        }
                    >
                        <span class="category-state">
                            {draft.effective(row.id)
                                ? 'Selected: '
                                : 'Not selected: '}
                        </span>
                        <span class="category-name">{row.name}</span>
                    </button>
                    {!shared && (
                        <button
                            disabled={disabled}
                            onClick={() => draft.choose(row.id, null)}
                            data-focus={'categories:inherit:' + row.id}
                            aria-label={'Reset ' + row.name}
                        >
                            Inherit
                        </button>
                    )}
                </div>
            ))}
        </div>
    );
}
