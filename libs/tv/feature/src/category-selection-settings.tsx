import {
    useCategoryInventory,
    useSelectionDraft,
} from './category-selection-editor-state';
import { useState } from 'preact/hooks';
import type { Category, Kind, ProviderClient } from '@iptvnator/tv/util';
import { CategoryRows } from './category-selection-rows';
import type { TvCategorySelection } from './use-category-selection';

const PAGE = 25;
type Props = {
    selection: TvCategorySelection;
    client?: ProviderClient;
    m3u: boolean;
    /** A browse picker edits only the current section and opens all choices immediately. */
    browseKind?: Kind;
};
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
                Stalker category editing is not available yet. For existing
                selections, browsing requires verifiable portal category data.
                Try a single category or change the sort if unavailable.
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
                <button onClick={selection.reload}>Retry</button>
            </section>
        );
    return <CategoryEditor {...props} />;
}
function CategoryEditor({ selection, client, m3u, browseKind }: Props) {
    const [kind, setKind] = useState<Kind>(browseKind ?? 'live');
    const [expanded, setExpanded] = useState(browseKind !== undefined);
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(0);
    const section = selection.sectionOf(kind);
    const snapshot = selection.snapshots[section];
    const inventory = useCategoryInventory(client, kind, m3u, expanded);
    const draft = useSelectionDraft(selection, snapshot, kind);
    const disabled =
        selection.saving ||
        selection.refreshing ||
        draft.changed ||
        !inventory.loaded ||
        inventory.loading ||
        !!inventory.error;
    const selectedCount = inventory.rows.filter((row) =>
        draft.effective(row.id)
    ).length;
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
        setExpanded(false);
        setKind(next);
        setQuery('');
        setPage(0);
        draft.setError('');
    };
    if (!snapshot) return <p>Category selections unavailable.</p>;
    return (
        <section>
            <h2>Category selections</h2>
            <p>
                {shared
                    ? 'Source defaults used by every profile until it chooses otherwise.'
                    : 'Your profile choices. Reset restores the source default.'}
            </p>
            {!m3u && browseKind === undefined && (
                <SectionButtons kind={kind} navigate={navigate} />
            )}
            {browseKind === undefined && (
                <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls="category-editor-choices"
                    data-focus="category-selection:open"
                    disabled={selection.saving}
                    onClick={() => {
                        if (expanded && draft.pending) {
                            draft.setError('Save or cancel changes first.');
                            return;
                        }
                        if (!expanded) selection.reload();
                        setExpanded(!expanded);
                    }}
                >
                    Choose categories
                    {inventory.rows.length
                        ? ` (${selectedCount}/${inventory.rows.length})`
                        : ''}
                </button>
            )}
            {expanded && (
                <CategoryChoices
                    selection={selection}
                    inventory={inventory}
                    draft={draft}
                    shared={shared}
                    disabled={disabled}
                    selectedCount={selectedCount}
                    browse={browseKind !== undefined}
                    filtered={filtered}
                    page={page}
                    setPage={setPage}
                    query={query}
                    setQuery={setQuery}
                />
            )}
            {(draft.error || inventory.error || selection.error) && (
                <p role="status">
                    {draft.error || inventory.error || selection.error}
                </p>
            )}
        </section>
    );
}
function CategoryChoices({
    selection,
    inventory,
    draft,
    shared,
    disabled,
    selectedCount,
    browse,
    filtered,
    page,
    setPage,
    query,
    setQuery,
}: {
    selection: TvCategorySelection;
    inventory: ReturnType<typeof useCategoryInventory>;
    draft: ReturnType<typeof useSelectionDraft>;
    shared: boolean;
    disabled: boolean;
    selectedCount: number;
    browse: boolean;
    filtered: Category[];
    page: number;
    setPage: (value: number | ((previous: number) => number)) => void;
    query: string;
    setQuery: (value: string) => void;
}) {
    return (
        <div id="category-editor-choices" class="category-editor-choices">
            {browse && inventory.loaded && (
                <p role="status">
                    {selectedCount}/{inventory.rows.length} categories selected
                </p>
            )}
            {shared && <DefaultButtons draft={draft} disabled={disabled} />}
            <label>
                Find a category{' '}
                <input
                    value={query}
                    onInput={(e) => {
                        setQuery(e.currentTarget.value);
                        setPage(0);
                    }}
                />
            </label>
            <p>
                {inventory.loading
                    ? 'Loading categories.'
                    : filtered.length + ' categories'}
            </p>
            <CategoryRows
                rows={filtered.slice(page * PAGE, (page + 1) * PAGE)}
                draft={draft}
                shared={shared}
                disabled={disabled}
            />
            {page > 0 && (
                <button onClick={() => setPage((n) => n - 1)}>
                    Previous categories
                </button>
            )}
            {(page + 1) * PAGE < filtered.length && (
                <button onClick={() => setPage((n) => n + 1)}>
                    More categories
                </button>
            )}
            <div>
                <button
                    disabled={!draft.pending || disabled}
                    onClick={() => void draft.save()}
                >
                    Save selections ({draft.count})
                </button>
                <button
                    disabled={!draft.pending || selection.saving}
                    onClick={draft.cancel}
                >
                    Cancel changes
                </button>
                <button
                    disabled={selection.saving || draft.pending}
                    onClick={() => {
                        selection.reload();
                        inventory.reload();
                    }}
                >
                    Refresh
                </button>
            </div>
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
            <button disabled={disabled} onClick={draft.changeDefault}>
                Change default
            </button>
            <button disabled={disabled} onClick={() => draft.all(false)}>
                Deselect all categories
            </button>
            <button disabled={disabled} onClick={() => draft.all(true)}>
                Select all categories
            </button>
        </div>
    );
}
