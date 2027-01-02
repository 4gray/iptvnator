import { useRef } from 'preact/hooks';
import { focusKey, pageScroller, restoreFocus } from '@iptvnator/tv/ui';
import type { Route } from './navigation';

export interface NavigationOrigin {
    focus: string;
    scroll: number;
}
export function navigationOrigin(focus = focusKey()): NavigationOrigin {
    return { focus, scroll: pageScroller()?.scrollTop ?? 0 };
}
/** Shared origin for detail/person navigation, including remote focus and scroll. */
export function useRouteHistory(
    route: Route,
    setRoute: (next: Route) => void,
    owns = () => true
) {
    const stack = useRef<{ route: Route; focus: string; scroll: number }[]>([]);
    const current = useRef(route);
    current.current = route;
    function visit(next: Route, focus: string, origin?: NavigationOrigin) {
        const previous = current.current;
        // Two activations before Preact commits must not push the same title twice.
        if (
            next.view === 'detail' &&
            previous.view === 'detail' &&
            next.item?.id === previous.item?.id &&
            next.item?.sourceId === previous.item?.sourceId
        )
            return;
        current.current = next;
        stack.current.push({
            route: previous,
            ...(origin ?? navigationOrigin()),
        });
        setRoute(next);
        restoreFocus(focus, '', 0, () => owns() && current.current === next);
    }
    return { stack, visit };
}
