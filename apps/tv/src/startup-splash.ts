const inputGuards = new WeakMap<Document, () => void>();

/** The fixed splash covers pointer targets but old TV engines can still send
 * Enter or Back to a focused button underneath it. Keep the guard on the
 * window capture phase, before the app/portal's own document handlers. */
export function installBootSplashInputGuard(doc = document): void {
    const splash = doc.getElementById('tv-boot-splash');
    const win = doc.defaultView;
    if (!splash || !win || inputGuards.has(doc)) return;
    const events = ['keydown', 'keyup', 'keypress', 'click'];
    const suppress = (event: Event) => {
        if (!doc.getElementById('tv-boot-splash')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
    };
    for (const type of events) win.addEventListener(type, suppress, true);
    inputGuards.set(doc, () => {
        for (const type of events)
            win.removeEventListener(type, suppress, true);
        inputGuards.delete(doc);
    });
}
/** A deliberate logo intro never blocks recovery or reduced-motion users. */
export function dismissBootSplash(immediate = false, doc = document): void {
    const splash = doc.getElementById('tv-boot-splash');
    if (!splash) return;
    const brand = splash.querySelector('.tv-startup-wordmark');
    const win = doc.defaultView;
    const remove = () => {
        splash.parentNode?.removeChild(splash);
        inputGuards.get(doc)?.();
    };
    splash.classList.add('tv-startup-ready');
    if (immediate || !brand || !win || doc.visibilityState === 'hidden') {
        remove();
        return;
    }
    const style = win.getComputedStyle(brand);
    // The bundle may finish after the CSS intro already ended (or reduced motion
    // disabled it). Never restart the animation or add another delay then.
    if (style.animationName !== 'tv-name-in' || Number(style.opacity) >= 1) {
        remove();
        return;
    }
    if (splash.hasAttribute('data-intro-end-pending')) return;
    splash.setAttribute('data-intro-end-pending', '');
    const finish = () => {
        win.clearTimeout(fallback);
        brand.removeEventListener('animationend', ended);
        remove();
    };
    const ended = (event: Event) => {
        if ((event as AnimationEvent).animationName === 'tv-name-in') finish();
    };
    // The animation event owns the normal handoff. This is only a fail-safe if
    // the old browser suppresses the end event after a visibility transition.
    const fallback = win.setTimeout(
        finish,
        Math.max(200, 4200 - win.performance.now())
    );
    brand.addEventListener('animationend', ended);
}
