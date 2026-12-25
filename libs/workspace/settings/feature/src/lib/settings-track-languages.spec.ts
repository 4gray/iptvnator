import {
    trackLanguageOptions,
    unlistedTrackLanguageOption,
} from './settings-track-languages';

describe('trackLanguageOptions', () => {
    it('names the languages in the UI language, sorted by name', () => {
        const options = trackLanguageOptions('en');
        const labels = options.map((option) => option.label);

        expect(options.find((option) => option.code === 'de')?.label).toBe(
            'German'
        );
        expect(labels).toEqual(
            [...labels].sort((a, b) => a.localeCompare(b, 'en'))
        );
    });

    it('accepts the app locale ids that are not BCP 47 tags', () => {
        expect(
            trackLanguageOptions('zhtw').find((option) => option.code === 'en')
                ?.label
        ).toBe('英文');
    });

    it('offers a remembered language outside the list as its own option', () => {
        expect(unlistedTrackLanguageOption('en', 'ka')).toEqual({
            code: 'ka',
            label: 'Georgian',
        });
        expect(unlistedTrackLanguageOption('en', 'de')).toBeNull();
        expect(unlistedTrackLanguageOption('en', '')).toBeNull();
    });
});
