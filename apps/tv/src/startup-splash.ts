/** A deliberate logo intro never blocks recovery or reduced-motion users. */
export function dismissBootSplash(immediate = false, doc = document): void {
    const splash = doc.getElementById('tv-boot-splash');
    if (!splash) return;
    const brand = splash.querySelector('.tv-startup-wordmark');
    const win = doc.defaultView;
    const remove = () => splash.parentNode?.removeChild(splash);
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
