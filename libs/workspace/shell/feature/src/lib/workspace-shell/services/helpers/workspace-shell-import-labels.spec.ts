import {
    buildXtreamRefreshPreparationPhaseLabel,
    buildXtreamRefreshPreparationTone,
} from './workspace-shell-import-labels';

const translate = (key: string) => key;

describe('Xtream refresh overlay labels', () => {
    it.each([
        ['collecting-user-data', 'XTREAM_REFRESH_COLLECTING_DATA', 'local'],
        ['deleting-content', 'XTREAM_REFRESH_DELETING_CONTENT', 'local'],
        ['loading-categories', 'XTREAM_IMPORT_LOADING', 'remote'],
        ['loading-content', 'XTREAM_IMPORT_LOADING', 'remote'],
        ['preparing', 'XTREAM_REFRESH_COLLECTING_DATA', 'local'],
        ['saving-categories', 'XTREAM_IMPORT_SAVING', 'local'],
        ['saving-content', 'XTREAM_IMPORT_SAVING', 'local'],
        ['restoring', 'XTREAM_IMPORT_RESTORING_RECENT', 'local'],
    ])('names the %s phase and where it runs', (phase, key, tone) => {
        expect(buildXtreamRefreshPreparationPhaseLabel(phase, translate)).toBe(
            `WORKSPACE.SHELL.${key}`
        );
        expect(buildXtreamRefreshPreparationTone(phase)).toBe(tone);
    });
});
