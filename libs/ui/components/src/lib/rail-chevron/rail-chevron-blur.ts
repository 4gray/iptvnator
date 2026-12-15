/**
 * Temporary rollback kill switch for the rail chevrons' dense fill. Set
 * `localStorage['ui:rail-chevron-blur'] = 'legacy'` to bring back the
 * backdrop blur on the dashboard and content rail chevrons. Scheduled for
 * removal within two releases.
 */
export const RAIL_CHEVRON_BLUR_KILL_SWITCH_KEY = 'ui:rail-chevron-blur';

export function isLegacyRailChevronBlur(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                RAIL_CHEVRON_BLUR_KILL_SWITCH_KEY
            ) === 'legacy'
        );
    } catch {
        return false;
    }
}
