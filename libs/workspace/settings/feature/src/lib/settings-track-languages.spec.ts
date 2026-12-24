import { trackLanguageOptions } from './settings-track-languages';

describe('trackLanguageOptions', () => {
    it('names the languages in the UI language, sorted by name', () => {
        const options = trackLanguageOptions('en', []);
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
            trackLanguageOptions('zhtw', []).find(
                (option) => option.code === 'en'
            )?.label
        ).toBe('英文');
    });

    it('adds a remembered language outside the offered list once', () => {
        const options = trackLanguageOptions('en', ['kat', 'de', '', null]);

        expect(options.filter((option) => option.code === 'kat')).toEqual([
            { code: 'kat', label: 'Georgian' },
        ]);
        expect(options.filter((option) => option.code === 'de')).toHaveLength(
            1
        );
    });
});
