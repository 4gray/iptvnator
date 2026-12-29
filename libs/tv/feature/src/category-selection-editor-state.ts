import { useEffect, useRef, useState } from 'preact/hooks';
import {
    compileCategorySelection,
    categorySelectionFenceKey,
    CATEGORY_SELECTION_MAX_CHOICES,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import type { Category, Kind, ProviderClient } from '@iptvnator/tv/util';
import type { TvCategorySelection } from './use-category-selection';

type Edit = boolean | null;

export function useCategoryInventory(
    client: ProviderClient | undefined,
    kind: Kind,
    m3u: boolean,
    enabled: boolean
) {
    const [rows, setRows] = useState<Category[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        setRows([]);
        setError('');
        if (!enabled || !client?.catalogCategories) return;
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
    }, [client, kind, revision, m3u, enabled]);
    return { rows, loading, error, reload: () => setRevision((n) => n + 1) };
}

export function useSelectionDraft(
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
        setError('');
        setDraft((old) => new Map(old).set(id, choice));
    };
    const all = (enabled: boolean) => {
        setError('');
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
        changeDefault: () => {
            setError('');
            setDefaultDraft(!defaultEnabled);
        },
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
