import { useRef, useState } from 'preact/hooks';
import { TvDialog, TvSelect, asName } from '@iptvnator/tv/ui';
import type { Category, Kind, ProviderClient } from '@iptvnator/tv/util';
import type { TvCategorySelection } from './use-category-selection';
import { CategorySelectionSettings } from './category-selection-settings';

type Props = {
    selection: TvCategorySelection;
    client?: ProviderClient;
    m3u: boolean;
    kind: Kind;
    /** Omit on the Live TV categories rail, where browse navigation already exists. */
    browse?: {
        current: string;
        categories: Category[];
        choose: (id: string) => void;
    };
};

/** Keep browse selection single-value. Management opens the authoritative,
 * unfiltered source inventory and edits only this verified section/scope. */
export function CategoryPicker({
    selection,
    client,
    m3u,
    kind,
    browse,
}: Props) {
    const [open, setOpen] = useState(false);
    const origin = useRef<HTMLButtonElement>();
    const canManage =
        selection.linked &&
        selection.supported &&
        selection.status !== 'legacy';
    const manage = (button: HTMLButtonElement) => {
        origin.current = button;
        selection.reload();
        setOpen(true);
    };
    const close = () => {
        if (selection.saving) return;
        setOpen(false);
        requestAnimationFrame(() => {
            if (origin.current?.isConnected)
                origin.current.focus({ preventScroll: true });
        });
    };
    return (
        <>
            {browse ? (
                <label>
                    <span class="filter-label">Category</span>
                    <TvSelect
                        label="Category"
                        focusKey="catalog-category"
                        value={browse.current}
                        options={[
                            { value: '', label: 'All categories' },
                            ...browse.categories.map((c) => ({
                                value: c.id,
                                label: asName(c.name),
                            })),
                        ]}
                        onChange={browse.choose}
                        secondaryAction={
                            canManage
                                ? {
                                      label: 'Manage categories',
                                      onSelect: manage,
                                  }
                                : undefined
                        }
                    />
                </label>
            ) : canManage ? (
                <button
                    type="button"
                    data-focus="live-manage-categories"
                    onClick={(e) => manage(e.currentTarget)}
                >
                    Manage categories
                </button>
            ) : null}
            {open && canManage && (
                <TvDialog
                    title="Manage categories"
                    close={close}
                    className="tv-category-manager"
                >
                    <CategorySelectionSettings
                        selection={selection}
                        client={client}
                        m3u={m3u}
                        browseKind={kind}
                    />
                </TvDialog>
            )}
        </>
    );
}
