import { useEffect, useRef } from 'preact/hooks';

/**
 * Media id behind a Home card's focus key: the id itself for Continue
 * watching, `["home", rail, id]` on the other rails.
 */
function cardId(key: string): string {
    try {
        const parts = JSON.parse(key) as unknown;
        if (Array.isArray(parts) && parts[0] === 'home')
            return String(parts[2] ?? '');
    } catch {
        /* A plain id. */
    }
    return key;
}

/**
 * Home rows scroll under a fixed hero. A focused card brings its row to the
 * top of the rows and, once focus rests on it, becomes the featured title.
 * Moving to another title retires a pending opening or retry at once, so an
 * action started on the new card is never cancelled by the late switch.
 */
export function useHomeFocus(feature: {
    id?: string;
    select: (id: string) => void;
    leave: () => void;
}) {
    const rows = useRef<HTMLDivElement>(null);
    const latest = useRef(feature);
    latest.current = feature;
    useEffect(() => {
        const root = rows.current;
        if (!root) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let aimed: string | undefined;
        const focused = (event: FocusEvent) => {
            const card = (event.target as HTMLElement).closest<HTMLElement>(
                '.rail > [data-focus], .rail > * > [data-focus]'
            );
            if (!card) return;
            const section = card.closest<HTMLElement>('section');
            // An air-mouse hover must not move the card away from the pointer.
            // The next click must activate the card that was actually aimed at.
            if (
                section &&
                !document.documentElement.classList.contains('tv-pointer')
            )
                root.scrollTop = section.offsetTop;
            const id = cardId(card.dataset.focus ?? '');
            // The card already aimed at stays the title, even before the
            // hero has caught up: focus returning to it retires nothing.
            if (!id || id === (aimed ?? latest.current.id)) return;
            aimed = id;
            clearTimeout(timer);
            latest.current.leave();
            timer = setTimeout(() => {
                timer = undefined;
                latest.current.select(id);
            }, 200);
        };
        // Focus leaving the rows (Up to the hero) ends the wait: the hero's
        // actions must act on the card just left, not on the title before it.
        const left = (event: FocusEvent) => {
            const next = event.relatedTarget as Node | null;
            if (!timer || (next && root.contains(next))) return;
            clearTimeout(timer);
            timer = undefined;
            if (aimed) latest.current.select(aimed);
        };
        root.addEventListener('focus', focused, true);
        root.addEventListener('blur', left, true);
        return () => {
            clearTimeout(timer);
            root.removeEventListener('focus', focused, true);
            root.removeEventListener('blur', left, true);
        };
    }, []);
    return rows;
}
