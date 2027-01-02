import {
    useCategoryInventory,
    useSelectionDraft,
} from './category-selection-editor-state';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Kind, ProviderClient } from '@iptvnator/tv/util';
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
function useCategoryPaging() {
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
    return { page, setPage, list, changePage };
}

function CategoryEditor({ selection, client, m3u, browseKind }: Props) {
    const [kind, setKind] = useState<Kind>(browseKind ?? 'live');
    const [expanded, setExpanded] = useState(browseKind !== undefined);
    const [query, setQuery] = useState('');
    const paging = useCategoryPaging();
    const { setPage } = paging;
    const section = selection.sectionOf(kind);
    const snapshot = selection.snapshots[section];
    const inventory = useCategoryInventory(client, kind, m3u, expanded);
    const draft = useSelectionDraft(selection, snapshot, kind);
    const disabled =
        selection.status !== 'ready' ||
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
        <section class="category-editor">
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
                    data-focus="categories:open"
                    disabled={selection.saving}
                    onClick={() => {
                        if (expanded && draft.pending) {
                            draft.setError('Save or cancel changes first.');
                            return;
                        }
                        if (!expanded) {
                            setPage(0);
                            selection.reload();
                        }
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
                    browseKind={browseKind}
                    filtered={filtered}
                    query={query}
                    setQuery={setQuery}
                    paging={paging}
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
    browseKind,
    filtered,
    query,
    setQuery,
    paging,
}: {
    selection: TvCategorySelection;
    inventory: ReturnType<typeof useCategoryInventory>;
    draft: ReturnType<typeof useSelectionDraft>;
    shared: boolean;
    disabled: boolean;
    selectedCount: number;
    browseKind?: Kind;
    filtered: ReturnType<typeof useCategoryInventory>['rows'];
    query: string;
    setQuery: (next: string) => void;
    paging: ReturnType<typeof useCategoryPaging>;
}) {
    const { page, setPage, list, changePage } = paging;
    const choices = useRef<HTMLDivElement>(null);
    const focused = useRef('');
    // Reconnecting can replace the rows. Restore the exact key after the
    // inventory and selection settle, unless focus has already moved.
    useLayoutEffect(() => {
        if (
            disabled ||
            !focused.current ||
            document.activeElement !== document.body
        )
            return;
        const buttons = choices.current!.querySelectorAll<HTMLButtonElement>(
            'button:not(:disabled)'
        );
        Array.from(buttons)
            .find((button) => button.dataset.focus === focused.current)
            ?.focus({ preventScroll: true });
    }, [disabled]);
    return (
        <div
            ref={choices}
            id="category-editor-choices"
            class="category-editor-choices"
            onFocusCapture={(event) => {
                focused.current =
                    (event.target as HTMLElement).dataset.focus ?? '';
            }}
        >
            {browseKind !== undefined && inventory.loaded && (
                <p role="status">
                    {selectedCount}/{inventory.rows.length} categories selected
                </p>
            )}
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
            <EditorActions
                draft={draft}
                selection={selection}
                disabled={disabled}
                refreshCategories={() => {
                    setPage(0);
                    selection.reload();
                    inventory.reload();
                }}
            />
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
function EditorActions({
    selection,
    draft,
    disabled,
    refreshCategories,
}: {
    refreshCategories: () => void;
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
                onClick={refreshCategories}
            >
                Refresh
            </button>
        </div>
    );
}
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
