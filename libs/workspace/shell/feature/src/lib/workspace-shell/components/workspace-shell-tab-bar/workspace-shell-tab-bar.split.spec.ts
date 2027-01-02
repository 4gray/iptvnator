import type { PortalRailLink } from '@iptvnator/portal/shared/util';
import { TestBed } from '@angular/core/testing';
import {
    splitTabBarLinks,
    touchPhoneViewport,
} from './workspace-shell-tab-bar.component';

const link = (
    path: string,
    section?: PortalRailLink['section']
): PortalRailLink => ({
    icon: 'x',
    tooltip: path,
    path: [path],
    ...(section ? { section } : {}),
});

const home = link('/workspace/dashboard');
const sources = link('/workspace/sources');
const favorites = link('/workspace/global-favorites');
const recent = link('/workspace/global-recent');
const workspace = [home, sources, favorites, recent];
const paths = (links: readonly PortalRailLink[]) => links.map((l) => l.path[0]);

describe('splitTabBarLinks', () => {
    it('shows Home and the workspace collections when no source is open', () => {
        const { tabs, more } = splitTabBarLinks(workspace, [], []);
        expect(paths(tabs)).toEqual(paths(workspace));
        expect(more).toEqual([]);
    });

    it('keeps global search out of the tab row: the header field opens it', () => {
        const search = link('/workspace/search');
        const { tabs, more } = splitTabBarLinks(
            [home, sources, search, favorites, recent],
            [],
            []
        );
        expect(paths(tabs)).toEqual(paths(workspace));
        expect(paths(more)).toEqual(['/workspace/search']);
    });

    it('shows Home and the source sections, with radio giving way first', () => {
        const stalker = [
            link('vod', 'vod'),
            link('itv', 'itv'),
            link('radio', 'radio'),
            link('series', 'series'),
        ];
        const search = link('search', 'search');
        const { tabs, more } = splitTabBarLinks(workspace, stalker, [search]);
        expect(paths(tabs)).toEqual([
            '/workspace/dashboard',
            'vod',
            'itv',
            'series',
        ]);
        expect(paths(more)).toEqual([
            'radio',
            'search',
            '/workspace/sources',
            '/workspace/global-favorites',
            '/workspace/global-recent',
        ]);
    });

    it('keeps every rail link reachable when the dashboard is off', () => {
        const xtream = [
            link('vod', 'vod'),
            link('live', 'live'),
            link('series', 'series'),
        ];
        const secondary = [link('recently-added', 'recently-added')];
        const { tabs, more } = splitTabBarLinks(
            [sources, favorites, recent],
            xtream,
            secondary
        );
        expect(paths(tabs)).toEqual(['vod', 'live', 'series']);
        expect(paths(more)).toEqual([
            'recently-added',
            '/workspace/sources',
            '/workspace/global-favorites',
            '/workspace/global-recent',
        ]);
        expect(tabs.length + more.length).toBe(3 + 1 + 3);
    });
});

describe('touchPhoneViewport', () => {
    const original = window.matchMedia;

    afterEach(() => {
        window.matchMedia = original;
    });

    it('is false where there is no matchMedia', () => {
        window.matchMedia = undefined as never;
        const shown = TestBed.runInInjectionContext(() => touchPhoneViewport());
        expect(shown()).toBe(false);
    });

    it('follows the touch phone query and stops listening on destroy', () => {
        let listener: (() => void) | undefined;
        const query = {
            matches: true,
            addEventListener: jest.fn((_: string, fn: () => void) => {
                listener = fn;
            }),
            removeEventListener: jest.fn(),
        };
        window.matchMedia = jest.fn(() => query) as never;

        const shown = TestBed.runInInjectionContext(() => touchPhoneViewport());
        expect(window.matchMedia).toHaveBeenCalledWith(
            expect.stringContaining('(pointer: coarse)')
        );
        expect(shown()).toBe(true);

        query.matches = false;
        listener?.();
        expect(shown()).toBe(false);

        TestBed.resetTestingModule();
        expect(query.removeEventListener).toHaveBeenCalledWith(
            'change',
            listener
        );
    });
});
