import { asName } from '@iptvnator/tv/ui';
import type { Category } from '@iptvnator/tv/util';

export function CategoryRows({
    rows,
    draft,
    shared,
    disabled,
}: {
    rows: Category[];
    draft: {
        effective: (id: string) => boolean;
        choose: (id: string, enabled: boolean | null) => void;
    };
    shared: boolean;
    disabled: boolean;
}) {
    return (
        <div
            class="category-editor-rows"
            role="region"
            aria-label="Category choices"
        >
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
                        <span class="category-name">{asName(row.name)}</span>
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
