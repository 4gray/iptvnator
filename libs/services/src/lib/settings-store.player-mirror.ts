import { Settings, VideoPlayer } from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Settings');

/**
 * Tells the desktop main process which player is saved. It creates the next
 * window with the Embedded MPV frame-copy engine (and the relaxed sandbox
 * that engine needs) only for users of that player, and it has no other way
 * to learn the choice before a renderer exists. Called on load and on every
 * saved player change, because the player also changes outside the settings
 * page. A no-op for a save that leaves the player alone and outside the
 * desktop app.
 */
function mirrorSavedPlayer(
    player: Settings['player'] | undefined
): void {
    const bridge = typeof window === 'undefined' ? undefined : window.electron;
    if (player === undefined || !bridge?.updateSettings) return;
    try {
        void Promise.resolve(bridge.updateSettings({ player })).catch((error) =>
            logger.warn('Failed to report the saved player.', error)
        );
    } catch (error) {
        logger.warn('Failed to report the saved player.', error);
    }
}

/**
 * Player follow-ups of a settings save that reached storage: report a
 * changed player to the main process, and warm Embedded MPV up while it is
 * the saved player.
 */
export async function afterPlayerSaved(
    changedPlayer: Settings['player'] | undefined,
    saved: Pick<Settings, 'player'>
): Promise<void> {
    mirrorSavedPlayer(changedPlayer);
    if (saved.player === VideoPlayer.EmbeddedMpv) {
        const { scheduleEmbeddedMpvPrepare } =
            await import('./settings-store.embedded-mpv');
        scheduleEmbeddedMpvPrepare();
    }
}

/**
 * The report after settings load. Skipped when the main process already had
 * the same answer at launch, so an ordinary start costs no IPC call; a
 * bridge that does not say is always told.
 */
export function mirrorLoadedPlayer(player: Settings['player']): void {
    const known =
        typeof window === 'undefined'
            ? undefined
            : window.electron?.embeddedMpvSelectedAtLaunch;
    if (known !== (player === VideoPlayer.EmbeddedMpv)) {
        mirrorSavedPlayer(player);
    }
}
