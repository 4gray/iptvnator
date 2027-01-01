import { computed } from '@angular/core';
import { playlistDisplayLabel } from '@iptvnator/shared/interfaces';

interface SourcedItem {
    readonly playlistId: string;
    readonly playlistName?: string | null;
}

/**
 * Names the source of a collection item, but only while the collection holds
 * items of more than one source: repeating the same name on every row or
 * poster says nothing. Pass the unfiltered items, so that typing a search
 * does not make the names come and go.
 */
export function createSourceLabel(
    items: () => readonly SourcedItem[]
): (item: SourcedItem) => string {
    const severalSources = computed(() => {
        const [first, ...rest] = items();
        return rest.some((item) => item.playlistId !== first.playlistId);
    });
    return (item) =>
        severalSources() ? playlistDisplayLabel(item.playlistName) : '';
}
