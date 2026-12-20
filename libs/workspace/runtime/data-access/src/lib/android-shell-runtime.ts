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
        classes.contains('tv-shell')
    );
}
