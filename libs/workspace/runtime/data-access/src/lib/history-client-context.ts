import { activePersonalScope } from '@iptvnator/services/profiles';
import { captureHistoryOwner } from '@iptvnator/services/history-events';
import { favoriteSourceRetirementKey } from '@iptvnator/services/favorites-sync';
import {
    parseHistoryScope,
    type HistoryScope,
} from '@iptvnator/shared/interfaces/history-sync';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import { historyContextsKey } from './history-contexts-key';

/** A cache stays owned by its captured server/profile even after the active client changes. */
export function createHistoryClientContext(
    instanceId: string,
    scope: PersonalScope,
    currentInstance: () => string | undefined
) {
    const key = historyContextsKey(instanceId, scope);
    const retirementKey = favoriteSourceRetirementKey(instanceId);
    const epoch = localStorage.getItem(retirementKey);
    const contexts = JSON.parse(
        localStorage.getItem(key) ?? '[]'
    ) as HistoryScope[];
    const owners = new Map<string, () => boolean>();
    const rememberOwners = (rows: HistoryScope[]) => {
        for (const context of rows)
            if (!owners.has(context.sourceId))
                owners.set(
                    context.sourceId,
                    captureHistoryOwner(
                        instanceId,
                        context.sourceId,
                        currentInstance
                    )
                );
    };
    rememberOwners(contexts);
    const ownsProfile = captureHistoryOwner(
        instanceId,
        undefined,
        currentInstance
    );
    const active = (source?: HistoryScope) =>
        ownsProfile() &&
        activePersonalScope() === scope &&
        (source
            ? (owners.get(source.sourceId)?.() ?? false)
            : localStorage.getItem(retirementKey) === epoch);
    return {
        contexts,
        storedContexts: (): HistoryScope[] => {
            try {
                const rows: unknown = JSON.parse(
                    localStorage.getItem(key) ?? '[]'
                );
                const parsed: HistoryScope[] = [];
                if (Array.isArray(rows))
                    for (const row of rows) {
                        try {
                            parsed.push(parseHistoryScope(row));
                        } catch {
                            /* Skip malformed cache rows. */
                        }
                    }
                return parsed;
            } catch {
                return [];
            }
        },
        active,
        remember: (rows: HistoryScope[]) => {
            if (!active()) throw new Error('History profile changed');
            rememberOwners(rows);
            localStorage.setItem(key, JSON.stringify(rows));
        },
        forgetDeletedProfile: () => {
            localStorage.removeItem(key);
            owners.clear();
        },
    };
}
