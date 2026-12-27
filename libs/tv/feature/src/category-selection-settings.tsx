import { useEffect, useRef, useState } from 'preact/hooks';
import {
    compileCategorySelection,
    categorySelectionFenceKey,
    CATEGORY_SELECTION_MAX_CHOICES,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import type { Category, Kind, ProviderClient } from '@iptvnator/tv/util';
import type { TvCategorySelection } from './use-category-selection';

const PAGE = 25;
type Edit = boolean | null;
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
                <button onClick={selection.reload}>Retry</button>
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

function useSelectionDraft(
    selection: TvCategorySelection,
    snapshot: CategorySelectionSnapshot | undefined,
    kind: Kind
) {
    const [draft, setDraft] = useState(new Map<string, Edit>());
    const [defaultDraft, setDefaultDraft] = useState<boolean>();
    const [error, setError] = useState('');
    const section = selection.sectionOf(kind);
    const fence = snapshot ? categorySelectionFenceKey(snapshot) : undefined;
    const previous = useRef(fence);
    const pending = draft.size > 0 || defaultDraft !== undefined;
    const changed = previous.current !== fence;
    const clear = () => {
        setDraft(new Map());
        setDefaultDraft(undefined);
    };
    useEffect(() => {
        if (changed && pending)
            setError(
                'Selections changed on another device. Review the latest values before editing.'
            );
        previous.current = fence;
        clear();
    }, [fence]);
    const allows = snapshot ? compileCategorySelection(snapshot) : () => false;
    const baseline = new Map(
        snapshot?.baseline.choices.map((c) => [c.categoryId, c.enabled])
    );
    const defaultEnabled =
        defaultDraft ?? snapshot?.baseline.defaultEnabled ?? true;
    const effective = (id: string) => {
        const choice = draft.get(id);
        if (choice !== undefined && choice !== null) return choice;
        if (selection.scope === 'shared')
            return choice === null
                ? defaultEnabled
                : (baseline.get(id) ?? defaultEnabled);
        return choice === null
            ? (baseline.get(id) ?? defaultEnabled)
            : allows(id);
    };
    const choose = (id: string, choice: Edit) => {
        if (!draft.has(id) && draft.size >= CATEGORY_SELECTION_MAX_CHOICES) {
            setError('Save these changes before editing more categories.');
            return;
        }
        setDraft((old) => new Map(old).set(id, choice));
    };
    const all = (enabled: boolean) => {
        setDefaultDraft(enabled);
        setDraft(
            new Map(snapshot?.baseline.choices.map((c) => [c.categoryId, null]))
        );
    };
    const save = async () => {
        if (changed || previous.current !== fence) {
            setError('Review the updated selections first.');
            return;
        }
        const ok = await selection.save(
            section,
            Array.from(draft, ([categoryId, enabled]) => ({
                categoryId,
                enabled,
            })),
            defaultDraft
        );
        if (ok) {
            clear();
            setError('Category selections saved.');
        }
    };
    return {
        effective,
        choose,
        all,
        defaultEnabled,
        changeDefault: () => setDefaultDraft(!defaultEnabled),
        save,
        changed,
        pending,
        count: draft.size,
        error,
        setError,
        cancel: () => {
            clear();
            setError('');
        },
    };
}

function CategoryEditor({ selection, client, m3u }: Props) {
    const [kind, setKind] = useState<Kind>('live');
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(0);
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
        <section>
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
                    disabled={
                        selection.saving ||
                        (draft.pending && selection.status !== 'stale')
                    }
                    onClick={() => {
                        selection.reload();
                        inventory.reload();
                    }}
                >
                    Refresh
                </button>
            </div>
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
                <div key={row.id}>
                    <button
                        data-focus={'category-selection:' + row.id}
                        aria-pressed={draft.effective(row.id)}
                        disabled={disabled}
                        onClick={() =>
                            draft.choose(row.id, !draft.effective(row.id))
                        }
                    >
                        {draft.effective(row.id)
                            ? 'Selected: '
                            : 'Not selected: '}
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
