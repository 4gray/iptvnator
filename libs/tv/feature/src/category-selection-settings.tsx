import {
    useCategoryInventory,
    useSelectionDraft,
} from './category-selection-editor-state';
import { useRef, useState } from 'preact/hooks';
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
function CategoryEditor({ selection, client, m3u }: Props) {
    const [kind, setKind] = useState<Kind>('live');
    const [expanded, setExpanded] = useState(false);
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(0);
    const section = selection.sectionOf(kind);
    const snapshot = selection.snapshots[section];
    const inventory = useCategoryInventory(client, kind, m3u, expanded);
    const draft = useSelectionDraft(selection, snapshot, kind);
    const disabled =
        selection.status !== 'ready' || selection.saving || draft.changed;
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
            {!m3u && <SectionButtons kind={kind} navigate={navigate} />}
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
            {expanded && (
                <div
                    id="category-editor-choices"
                    class="category-editor-choices"
                >
                    {shared && (
                        <DefaultButtons draft={draft} disabled={disabled} />
                    )}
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
                    <EditorActions
                        draft={draft}
                        selection={selection}
                        disabled={disabled}
                        refresh={() => {
                            selection.reload();
                            inventory.reload();
                        }}
                    />
                </div>
            )}
            {(draft.error || inventory.error || selection.error) && (
                <p role="status">
                    {draft.error || inventory.error || selection.error}
                </p>
            )}
        </section>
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
function EditorActions({
    draft,
    selection,
    disabled,
    refresh,
}: {
    draft: Draft;
    selection: TvCategorySelection;
    disabled: boolean;
    refresh: () => void;
}) {
    return (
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
                disabled={
                    selection.saving ||
                    (draft.pending && selection.status !== 'stale')
                }
                onClick={refresh}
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
                <div class="category-choice-row" key={row.id}>
                    <button
                        data-focus={'category-selection:' + row.id}
                        aria-pressed={draft.effective(row.id)}
                        disabled={disabled}
                        onClick={() =>
                            draft.choose(row.id, !draft.effective(row.id))
                        }
                    >
                        <span
                            class="category-choice-check"
                            aria-hidden="true"
                            data-checked={
                                draft.effective(row.id) ? 'true' : 'false'
                            }
                        />
                        {row.name}
                    </button>
                    {!shared && (
                        <button
                            disabled={disabled}
                            onClick={() => draft.choose(row.id, null)}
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
