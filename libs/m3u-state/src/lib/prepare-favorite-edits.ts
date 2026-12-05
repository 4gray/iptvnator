/** Load the edit handler before a routed channel list can accept its first offline action. */
export async function prepareM3uFavoriteEdits(): Promise<void> {
    await import('./favorites.effect-handler');
}
