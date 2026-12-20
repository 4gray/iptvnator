import { TvIcon } from '@iptvnator/tv/ui';
import { useEffect, useRef, useState } from 'preact/hooks';
import { mainNavigation } from './navigation';
import type { View } from './navigation';

type RailState = 'closed' | 'open' | 'chosen';

/**
 * Where a moving pointer leaves the rail. Closed, only the rail itself opens
 * it. Open, it lasts while the cursor is within its open width, labels
 * included. After a choice the cursor may still rest over the labels, so the
 * next movement there opens it again.
 */
function railAfterMove(
    state: RailState,
    event: MouseEvent,
    aside: HTMLElement,
    openWidth: number
): RailState {
    if (state === 'closed')
        return (event.target as Element).closest?.('aside') === aside
            ? 'open'
            : 'closed';
    return event.clientX < openWidth ? 'open' : 'closed';
}

/**
 * The icon rail. Under a pointer it opens to its full width, so a whole row
 * takes the click and the cursor can travel along a label. Choosing a section
 * closes it, which gives the page back at once.
 */
export function MainRail({
    current,
    hidden,
    open,
}: {
    current: View;
    hidden: boolean;
    open: (view: View) => void;
}) {
    const [state, setState] = useState<RailState>('closed');
    const aside = useRef<HTMLElement>(null);
    const openWidth = useRef(0);
    useEffect(() => {
        const moved = (event: MouseEvent) => {
            const rail = aside.current;
            // Layout changes replay the last position with no movement.
            if (!rail || (!event.movementX && !event.movementY)) return;
            setState((state) =>
                railAfterMove(
                    state,
                    event,
                    rail,
                    state === 'open' ? rail.offsetWidth : openWidth.current
                )
            );
        };
        const left = () => setState('closed');
        document.addEventListener('mousemove', moved);
        document.documentElement.addEventListener('mouseleave', left);
        return () => {
            document.removeEventListener('mousemove', moved);
            document.documentElement.removeEventListener('mouseleave', left);
        };
    }, []);
    return (
        <aside
            ref={aside}
            hidden={hidden}
            class={state === 'open' ? 'rail-open' : undefined}
        >
            <div class="wordmark">
                ip<span>tv</span>
            </div>
            <nav aria-label="Main navigation">
                {mainNavigation.map(([view, label]) => (
                    <button
                        data-focus={`nav:${view}`}
                        aria-current={current === view ? 'page' : undefined}
                        onClick={() => {
                            // Measured while the rail is still open on screen.
                            if (state === 'open' && aside.current)
                                openWidth.current = aside.current.offsetWidth;
                            setState((state) =>
                                state === 'open' ? 'chosen' : state
                            );
                            open(view);
                        }}
                    >
                        <span class="nav-icon" aria-hidden="true">
                            <TvIcon name={view} />
                        </span>
                        <span class="nav-label">{label}</span>
                    </button>
                ))}
            </nav>
        </aside>
    );
}
