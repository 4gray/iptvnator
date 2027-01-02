import type { Source } from '@iptvnator/tv/util';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type {
    HistoryScope,
    HistoryOperation,
} from '@iptvnator/shared/interfaces/history-sync';
export type LinkedSource = Source & { libraryId: string };
export const sources: LinkedSource[] = ['first', 'second'].map((id) => ({
    id: `local-${id}`,
    libraryId: `server-${id}`,
    name: `Synthetic ${id}`,
    provider: 'xtream',
    url: 'https://provider.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
}));
export const binding = (source: LinkedSource) => ({
    localId: source.id,
    sourceId: source.libraryId,
    sourceIncarnation: `inc-${source.id}`,
});
export const historyScope = (
    source: LinkedSource,
    personalScope: PersonalScope
): HistoryScope => ({
    ...binding(source),
    instanceId: 'synthetic-instance',
    provider: 'xtream',
    ...(personalScope === 'shared' ? {} : { personalScope }),
});
export const operation: HistoryOperation = {
    kind: 'touch',
    operationId: 'synthetic-operation',
    deviceId: 'synthetic-device',
    baseRevision: 0,
    reference: { provider: 'xtream', kind: 'movie', id: '101' },
    viewedAt: 10,
};
