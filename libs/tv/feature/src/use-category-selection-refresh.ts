import { useEffect, useRef } from 'preact/hooks';

export function useSelectionRefresh(
    key: string,
    linked: boolean,
    allowed: () => boolean,
    reload: () => void,
    browseView: string
) {
    const callbacks = useRef({ allowed, reload });
    callbacks.current = { allowed, reload };
    const previous = useRef({ key, browseView, at: Date.now() });
    useEffect(() => {
        const old = previous.current;
        const at = Date.now();
        if (old.key !== key) {
            previous.current = { key, browseView, at };
            return;
        }
        if (browseView !== old.browseView) {
            previous.current = { ...old, browseView };
            if (
                linked &&
                ['home', 'movies', 'series', 'live', 'settings'].includes(
                    browseView
                ) &&
                at - old.at >= 15000 &&
                callbacks.current.allowed() &&
                document.visibilityState !== 'hidden'
            ) {
                previous.current.at = at;
                callbacks.current.reload();
            }
        }
    }, [key, linked, browseView]);
    useEffect(() => {
        if (!linked) return;
        const refresh = () => {
            if (
                callbacks.current.allowed() &&
                document.visibilityState !== 'hidden'
            )
                callbacks.current.reload();
        };
        const timer = setInterval(refresh, 60_000);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [key, linked]);
}
