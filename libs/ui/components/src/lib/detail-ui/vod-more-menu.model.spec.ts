import {
    findVodMenuItem,
    type VodMoreMenuSection,
} from './vod-more-menu.model';

const SECTIONS: VodMoreMenuSection[] = [
    {
        items: [
            { id: 'external-player', labelKey: 'OPEN', icon: 'open_in_new' },
        ],
    },
    {
        items: [
            { id: 'start-over', labelKey: 'RESTART', icon: 'replay' },
            { id: 'reset', labelKey: 'RESET', icon: 'history' },
        ],
    },
];

describe('findVodMenuItem', () => {
    it('finds a row in any section', () => {
        expect(findVodMenuItem(SECTIONS, 'external-player')).toBe(
            SECTIONS[0].items[0]
        );
        expect(findVodMenuItem(SECTIONS, 'start-over')).toBe(
            SECTIONS[1].items[0]
        );
    });

    it('returns null when no section has the row', () => {
        expect(findVodMenuItem(SECTIONS, 'missing')).toBeNull();
        expect(findVodMenuItem([], 'start-over')).toBeNull();
    });
});
