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

/** The first usable view owns input immediately, even mid-animation. */
export function dismissBootSplash(doc = document): void {
    const splash = doc.getElementById('tv-boot-splash');
    splash?.parentNode?.removeChild(splash);
    inputGuards.get(doc)?.();
}
