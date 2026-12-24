import { WorkspacePortalContext } from '@iptvnator/workspace/shell/util';
import {
    resolveSearchScopeLabel,
    SearchScopeContext,
} from './workspace-shell-search-labels';

const LABELS: Record<string, string> = {
    'WORKSPACE.SHELL.RAIL_LIVE': 'Live TV',
    'WORKSPACE.SHELL.RAIL_RADIO': 'Radio',
    'WORKSPACE.SHELL.RAIL_MOVIES': 'Movies',
};

function scope(overrides: Partial<SearchScopeContext>): SearchScopeContext {
    return {
        kind: 'stalker' as SearchScopeContext['kind'],
        context: {
            provider: 'stalker',
            playlistId: 'portal-1',
        } as WorkspacePortalContext,
        section: 'itv',
        translate: (key) => LABELS[key] ?? key,
        xtreamCategory: null,
        stalkerCategoryName: '',
        ...overrides,
    };
}

describe('resolveSearchScopeLabel', () => {
    it('names the section once when no category is open', () => {
        expect(resolveSearchScopeLabel(scope({}))).toBe('Live TV');
        expect(resolveSearchScopeLabel(scope({ section: 'radio' }))).toBe(
            'Radio'
        );
    });

    it('names the section once when the category repeats it', () => {
        expect(
            resolveSearchScopeLabel(
                scope({ section: 'radio', stalkerCategoryName: ' radio ' })
            )
        ).toBe('Radio');
    });

    it('adds the open category to the section', () => {
        expect(
            resolveSearchScopeLabel(scope({ stalkerCategoryName: 'Newsroom' }))
        ).toBe('Live TV / Newsroom');
        expect(
            resolveSearchScopeLabel(
                scope({
                    context: {
                        provider: 'xtreams',
                        playlistId: 'x-1',
                    } as WorkspacePortalContext,
                    section: 'vod',
                    xtreamCategory: { category_name: 'Action & Mystery' },
                })
            )
        ).toBe('Movies / Action & Mystery');
    });
});
