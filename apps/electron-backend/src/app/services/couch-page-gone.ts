/**
 * Calls `gone` when the document that switched the couch mode on no longer
 * runs: a reload or another page, or a dead renderer. The next page opts in
 * again by itself.
 */
export function onCouchPageGone(
    contents: Electron.WebContents,
    gone: () => void
): void {
    // Not emitted for the router's in-page navigations.
    contents.on('did-navigate', () => gone());
    contents.on('render-process-gone', () => gone());
}
