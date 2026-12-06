/** Load the edit handler before a routed channel list can accept its first offline action. */
export async function prepareM3uFavoriteEdits(): Promise<void> {
    try {
        await import('./favorites.effect-handler');
    } catch {
        // Preloading is best effort; the edit effect handles an unavailable handler.
        // Catalog navigation and playback must not depend on favorites.
    }
}
