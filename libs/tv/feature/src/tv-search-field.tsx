import type { TvModel } from './use-tv';

/** Same remote-editable search contract in catalogue and channel browsing. */
export function TvSearchField({
    tv,
    label,
    placeholder = label,
    focusKey,
    className,
}: {
    tv: TvModel;
    label: string;
    placeholder?: string;
    focusKey: string;
    className: string;
}) {
    const searching = tv.catalogRetaining && tv.catalogBusy;
    return (
        <label class={`tv-search-field ${className}`}>
            <span class="filter-label">{label}</span>
            <input
                type="search"
                aria-label={label}
                aria-busy={searching ? 'true' : undefined}
                placeholder={placeholder}
                data-focus={focusKey}
                value={tv.route.query}
                maxLength={200}
                onInput={(event) => {
                    const query = event.currentTarget.value;
                    tv.setRoute({
                        ...tv.route,
                        query,
                        category:
                            tv.route.view === 'search' && !query.trim()
                                ? ''
                                : tv.route.category,
                        page: 0,
                    });
                }}
            />
            <svg
                class="tv-search-icon"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                aria-hidden="true"
                focusable="false"
            >
                <circle cx="10.5" cy="10.5" r="6.5" />
                <path d="M16 16l5 5" />
            </svg>
            {searching ? (
                <span role="status" class="tv-search-pending">
                    Searching...
                </span>
            ) : null}
        </label>
    );
}
