import type { CategorySelectionSettings } from '@iptvnator/tv/feature';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';

export type Selection = Parameters<
    typeof CategorySelectionSettings
>[0]['selection'];
export const fixture = (
    scope: CategorySelectionSnapshot['address']['scope']
) => {
    const snapshot: CategorySelectionSnapshot = {
        version: 1,
        address: {
            instanceId: 'synthetic-instance',
            sourceId: 'source',
            sourceIncarnation: 'incarnation',
            provider: 'xtream',
            section: 'live',
            scope,
        },
        baseline: {
            revision: 1,
            defaultEnabled: true,
            choices: [{ categoryId: '2', enabled: false }],
        },
        overrides: scope === 'shared' ? null : { revision: 0, choices: [] },
        etag: '"pref-1"',
    };
    const saved: unknown[][] = [];
    const selection = {
        status: 'ready',
        error: undefined,
        snapshots: { live: snapshot },
        scope,
        linked: true,
        supported: true,
        key: 'pref-1',
        ready: true,
        saving: false,
        refreshing: false as boolean,
        projections: {},
        sectionOf: () => 'live',
        reload: () => undefined,
        save: async (...args: unknown[]) => {
            saved.push(args);
            return true;
        },
    } satisfies Selection;
    return { selection, saved };
};
