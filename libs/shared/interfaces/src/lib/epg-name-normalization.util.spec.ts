import {
    normalizeEpgName,
    normalizeEpgNameFlexibly,
} from './epg-name-normalization.util';

describe('EPG name normalization', () => {
    it('builds conservative keys without accents, separators or quality labels', () => {
        expect(normalizeEpgName('Café Sports HD')).toBe('cafe sports');
        expect(normalizeEpgName('Synthetic.Channel UHD')).toBe(
            'synthetic channel'
        );
    });

    it('builds compact flexible keys and strips terminal quality labels', () => {
        expect(normalizeEpgNameFlexibly('Café-Sports HD')).toBe('cafesports');
        expect(normalizeEpgNameFlexibly('Synthetic.Full HD')).toBe('synthetic');
    });
});
