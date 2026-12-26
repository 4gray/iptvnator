import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { titleMatchNavigation } from './title-match-navigation';
import { buildStalkerDetailNavigationTarget } from './workspace-portal-navigation';

const match: CatalogTitleMatch = {
    queryTitle: 'Night Ferry',
    playlistId: 'nova',
    playlistName: 'Nova TV',
    categoryId: 7,
    xtreamId: 42,
    type: 'movie',
    trailingYear: null,
};

describe('titleMatchNavigation', () => {
    it('opens an Xtream title on its own route', () => {
        expect(titleMatchNavigation(match, '/back').link).toEqual([
            '/workspace/xtreams',
            'nova',
            'vod',
            '7',
            '42',
        ]);
        expect(
            titleMatchNavigation({ ...match, type: 'series' }, '/back').link
        ).toEqual(['/workspace/xtreams', 'nova', 'series', '7', '42']);
    });

    it.each([
        ['vod', 'movie'],
        ['series', 'series'],
    ] as const)(
        'opens a Stalker title of the %s catalog there, with the way back',
        (section, type) => {
            const item = { id: '42', name: 'Night Ferry' };
            const stalker = {
                section,
                categoryId: '7',
                item,
            } as unknown as CatalogTitleMatch['stalker'];

            const target = titleMatchNavigation({ ...match, stalker }, '/back');

            expect(target).toEqual(
                buildStalkerDetailNavigationTarget({
                    playlistId: 'nova',
                    type,
                    categoryId: '7',
                    item,
                    returnTo: '/back',
                })
            );
            expect(JSON.stringify(target.state)).toContain('/back');
        }
    );
});
