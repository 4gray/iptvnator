import { useRef, useState } from 'preact/hooks';
import {
    createNativeFavoriteView,
    sameFavoriteScope,
    type NativeFavoriteView,
} from '@iptvnator/tv/data-access';
import type { useUserData } from './user-data';
import type { UserData } from '@iptvnator/tv/util';

/** Resolve the native view from the committed repository even when a consent
 * update completes before Preact has rerendered the old Settings closure. */
export function useNativeFavoriteView(user: ReturnType<typeof useUserData>) {
    const { data, repo, update, ownsView } = user;
    const [, redraw] = useState(0);
    const latest = useRef({ repo, ownsView });
    latest.current = { repo, ownsView };
    const current = () => latest.current.repo.current!.data;
    const active = useRef<{ start: UserData; view: NativeFavoriteView }>();
    function native() {
        const start = current();
        if (active.current && sameFavoriteScope(start, active.current.start))
            return active.current.view;
        const view = createNativeFavoriteView(
            start,
            current,
            () => latest.current.ownsView(),
            () => redraw((n) => n + 1)
        );
        active.current = view ? { start, view } : undefined;
        return view;
    }
    return {
        native,
        data: native()?.view(data) ?? data,
        current: () => native()?.view(current()) ?? current(),
        update: (change: (data: UserData) => UserData) => {
            const view = native();
            return view ? view.update(change) : update(change);
        },
    };
}
