import { COUCH_MODE_CLASS } from '@iptvnator/shared/interfaces';

/** The native bridge exists at document start, before the layout script adds CSS classes. */
export function isAndroidShellRuntime(): boolean {
    const scope = globalThis.window as
        (Window & { TvShell?: { postMessage?: unknown } }) | undefined;
    if (!scope) return false;
    const classes = scope.document.documentElement.classList;
    return (
        typeof scope.TvShell?.postMessage === 'function' ||
        'HostedAccessApi' in scope ||
        classes.contains('android-tv-shell') ||
        // The desktop couch mode loads the TV layer, and its class, too.
        (classes.contains('tv-shell') && !classes.contains(COUCH_MODE_CLASS))
    );
}
