import { HistorySyncClient } from '@iptvnator/services/history-sync';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { Playlist } from '@iptvnator/shared/interfaces';
import {
    emptyHistoryRecord,
    type HistoryRecord,
    type HistoryScope,
} from '@iptvnator/shared/interfaces/history-sync';

export function createHistoryAdapterFixture(
    provider: HistoryScope['provider'],
    personalScope?: PersonalScope
) {
    const scope: HistoryScope = {
        instanceId: 'nas',
        sourceId: 'source',
        sourceIncarnation: 'first',
        provider,
        ...(personalScope && personalScope !== 'shared'
            ? { personalScope }
            : {}),
    };
    let record: HistoryRecord = emptyHistoryRecord();
    const store = {
        read: async () => JSON.parse(JSON.stringify(record)),
        mutate: async (
            _s: HistoryScope,
            update: (r: HistoryRecord) => HistoryRecord
        ) => {
            return (record = update(JSON.parse(JSON.stringify(record))));
        },
    };
    const client = new HistorySyncClient(store, {
        scope: personalScope,
        instanceId: 'nas',
        deviceId: 'device',
        active: () => true,
        consent: () => null,
        contexts: [scope],
        request: async () => {
            throw new Error('offline');
        },
        remember: () => undefined,
        changed: () => undefined,
    });
    return {
        client,
        record: (value: HistoryRecord) => (record = value),
        read: () => record,
    };
}

export const historyAdapterPlaylist = {
    _id: 'source',
    title: 'Synthetic source',
    count: 0,
    importDate: '',
    autoRefresh: false,
} as Playlist;
