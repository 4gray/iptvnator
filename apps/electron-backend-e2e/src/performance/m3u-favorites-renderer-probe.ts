export interface RendererProbe {
    click: number | null;
    icon: number | null;
    maxTimerDelayMs: number;
    stop(): void;
}
declare global {
    interface Window {
        __m3uFavoriteProbe?: RendererProbe;
    }
}
/** Self-contained: Playwright serializes this function into the renderer. */
export function installM3uFavoriteRendererProbe(
    element: Element,
    expected: string
) {
    window.__m3uFavoriteProbe?.stop();
    const now = () => performance.timeOrigin + performance.now();
    const probe: RendererProbe = {
        click: null,
        icon: null,
        maxTimerDelayMs: 0,
        stop: () => {
            clearInterval(timer);
            observer.disconnect();
        },
    };
    let previousTick = now();
    const timer = setInterval(() => {
        const tick = now();
        if (probe.click)
            probe.maxTimerDelayMs = Math.max(
                probe.maxTimerDelayMs,
                tick - previousTick - 10
            );
        previousTick = tick;
    }, 10);
    const observer = new MutationObserver(() => {
        if (
            probe.click &&
            !probe.icon &&
            element.querySelector('mat-icon')?.textContent?.trim() === expected
        )
            probe.icon = now();
    });
    observer.observe(element, {
        subtree: true,
        childList: true,
        characterData: true,
    });
    element.addEventListener(
        'click',
        () => {
            probe.click = now();
            previousTick = now();
        },
        { capture: true, once: true }
    );
    window.__m3uFavoriteProbe = probe;
}
