import { Injectable } from '@angular/core';
import type { PortalCatalogSortMode } from '@iptvnator/portal/shared/util';

/**
 * A sort order for the next catalog entry only, such as "newest first" from
 * Recently added's "Browse all". The catalog restores the saved order on
 * entry, so the request goes through here instead of the store, and it is
 * not saved: the user's own choice stays theirs.
 */
@Injectable({ providedIn: 'root' })
export class XtreamCatalogSortOverride {
    private pending: PortalCatalogSortMode | null = null;

    request(mode: PortalCatalogSortMode): void {
        this.pending = mode;
    }

    /** The requested order, once. */
    consume(): PortalCatalogSortMode | null {
        const mode = this.pending;
        this.pending = null;
        return mode;
    }
}
