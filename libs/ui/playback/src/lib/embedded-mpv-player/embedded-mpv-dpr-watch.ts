/**
 * Page zoom and monitor DPI rescale the CSS→native-pixel mapping the backend
 * applies to the player bounds. Moving the window to a display with a
 * different scale can keep the CSS layout identical (no resize, no
 * ResizeObserver), so watch devicePixelRatio through a re-armed matchMedia
 * query and report each change. Returns the function that stops the watch.
 */
export function watchDevicePixelRatio(onChange: () => void): () => void {
    let detach: (() => void) | null = null;
    const arm = () => {
        detach?.();
        detach = null;
        const query = window.matchMedia?.(
            `(resolution: ${window.devicePixelRatio}dppx)`
        );
        if (!query) {
            return;
        }
        const changed = () => {
            arm();
            onChange();
        };
        query.addEventListener('change', changed);
        detach = () => query.removeEventListener('change', changed);
    };
    arm();
    return () => {
        detach?.();
        detach = null;
    };
}
