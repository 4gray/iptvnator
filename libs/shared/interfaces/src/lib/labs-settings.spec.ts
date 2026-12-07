import {
    DEFAULT_LABS_SETTINGS,
    normalizeLabsSettings,
} from './labs-settings';

describe('normalizeLabsSettings', () => {
    it('keeps every lab off when nothing was stored', () => {
        expect(normalizeLabsSettings(undefined)).toEqual(DEFAULT_LABS_SETTINGS);
        expect(normalizeLabsSettings(null)).toEqual(DEFAULT_LABS_SETTINGS);
        expect(normalizeLabsSettings('on')).toEqual(DEFAULT_LABS_SETTINGS);
    });

    it('turns a lab on only for an explicit true', () => {
        expect(normalizeLabsSettings({ explore: true }).explore).toBe(true);
        expect(normalizeLabsSettings({ explore: 'true' }).explore).toBe(false);
        expect(normalizeLabsSettings({ explore: 1 }).explore).toBe(false);
    });

    it('keeps offered option values and drops the rest', () => {
        expect(
            normalizeLabsSettings({
                explore: true,
                exploreOptions: { maxLinks: 16, availableOnly: true },
            })
        ).toEqual({
            explore: true,
            exploreOptions: { maxLinks: 16, availableOnly: true },
        });
        expect(
            normalizeLabsSettings({ exploreOptions: { maxLinks: 99 } })
                .exploreOptions
        ).toEqual(DEFAULT_LABS_SETTINGS.exploreOptions);
    });
});
