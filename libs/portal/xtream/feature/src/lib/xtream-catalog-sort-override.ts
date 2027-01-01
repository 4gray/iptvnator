import { Injectable } from '@angular/core';
import type { PortalCatalogSortMode } from '@iptvnator/portal/shared/util';

/**
 * A sort order for the next catalog entry only, such as "newest first" from
 * Recently added's "Browse all". The catalog restores the saved order on
 * entry, so the request goes through here instead of the store, and it is
 * not saved: the user's own choice stays theirs.
 */
/** Long enough for the navigation it was made for, short enough that a
 * request whose catalog opened in another tab never reaches a later visit. */
const REQUEST_LIFETIME_MS = 5_000;

@Injectable({ providedIn: 'root' })
export class XtreamCatalogSortOverride {
    private pending: {
        readonly mode: PortalCatalogSortMode;
        readonly at: number;
    } | null = null;

    request(mode: PortalCatalogSortMode): void {
        this.pending = { mode, at: Date.now() };
    }

    /** The requested order, once, while it is fresh. */
    consume(): PortalCatalogSortMode | null {
        const pending = this.pending;
        this.pending = null;
        return pending && Date.now() - pending.at <= REQUEST_LIFETIME_MS
            ? pending.mode
            : null;
    }
}
