import { DestroyRef, inject, signal, type Signal } from '@angular/core';
import { PortalRailLink } from '@iptvnator/portal/shared/util';
import {
    heightAbove,
    viewportMediaQuery,
    widthAbove,
} from '@iptvnator/ui/breakpoints';

const SHORT_LABEL_KEYS: Readonly<Record<string, string>> = {
    '/workspace/global-favorites': 'WORKSPACE.SHELL.RAIL_GLOBAL_FAVORITES',
    '/workspace/search': 'PORTALS.SIDEBAR.SEARCH',
    // "Recently viewed" does not fit a fifth of a phone's tab bar.
    '/workspace/global-recent': 'PORTALS.SIDEBAR.RECENT',
};

/**
 * A label under an icon has room for a word or two: the rail's longer
 * names get a short one. Null keeps the link's own name.
 */
export function railShortLabelKey(link: PortalRailLink): string | null {
    return SHORT_LABEL_KEYS[link.path.join('/')] ?? null;
}

/**
 * The touch tablet: wider than a phone and tall enough for a taller rail,
 * which leaves a phone on its side with the icons alone. The shell's
 * stylesheet widens the rail column under the same query.
 */
const TOUCH_RAIL_LABELS_QUERY = `${widthAbove('phone')} and ${heightAbove('compact')} and (pointer: coarse)`;

/**
 * True where the rail's icons carry their names: touch has no hover for
 * the tooltips. The labels are rendered from this, so a mouse window
 * carries no hidden copy of them. Call in an injection context.
 */
export function touchRailLabels(): Signal<boolean> {
    const query = viewportMediaQuery(TOUCH_RAIL_LABELS_QUERY);
    const matches = signal(query?.matches ?? false);
    if (query) {
        const onChange = () => matches.set(query.matches);
        query.addEventListener('change', onChange);
        inject(DestroyRef).onDestroy(() =>
            query.removeEventListener('change', onChange)
        );
    }
    return matches.asReadonly();
}
