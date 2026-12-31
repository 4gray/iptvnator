import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';

export const linkedServer = {
    instanceId: 'nas',
    apiUrl: 'https://example.test',
};
/** Both lists and their editor start from one synthetic server selection. */
export function linkedGroups(sourceId: string): CategorySelectionSnapshot {
    return {
        version: 1,
        address: {
            instanceId: 'nas',
            sourceId,
            sourceIncarnation: 'inc',
            provider: 'm3u',
            section: 'live',
            scope: 'shared',
        },
        baseline: {
            revision: 1,
            defaultEnabled: false,
            choices: [
                { categoryId: 'News', enabled: true },
                { categoryId: '', enabled: true },
            ],
        },
        overrides: null,
        etag: '"one"',
    };
}
