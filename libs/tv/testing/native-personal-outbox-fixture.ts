import { NativePersonalOutbox } from '@iptvnator/tv/data-access/native-personal-outbox';
import { NativeActivityOutbox } from '@iptvnator/tv/data-access/native-activity-outbox';
import { NativeHistoryOutbox } from '@iptvnator/tv/data-access/native-history-outbox';
import type {
    ActivityAddress,
    ActivityLocalRecord,
} from '@iptvnator/shared/interfaces/activity-sync';
import type {
    HistoryScope,
    HistoryState,
    HistoryRecord,
    HistoryOperation,
} from '@iptvnator/shared/interfaces/history-sync';
import { profileScope } from '@iptvnator/shared/interfaces/profiles';
import type {
    ActivityReadConsent,
    HistoryReadConsent,
} from '@iptvnator/tv/util';

export const owner = 'com.iptvnator.tv.serverclient';
export const scope = profileScope('11111111-2222-4333-8444-555555555555');
export const consent = {
    instanceId: 'instance',
    url: 'https://library.test/api',
    scope,
    generation: 'consent',
    mode: 'write' as const,
};
export const ctx = {
    sourceId: 'source',
    sourceIncarnation: 'incarnation',
    provider: 'xtream' as const,
};
export const historyScope: HistoryScope = {
    ...ctx,
    instanceId: consent.instanceId,
    personalScope: scope,
};
export const address = (id: number): ActivityAddress => ({
    ...ctx,
    instanceId: consent.instanceId,
    scope,
    content: { provider: 'xtream', kind: 'vod', id: String(id) },
});
export const memory = () => {
    let raw: string | null = null;
    let writes = 0;
    let reads = 0;
    let reject = false;
    const store = {
        getItem: async () => {
            reads++;
            return raw;
        },
        setItem: async (_key: string, value: string) => {
            if (reject) throw new DOMException('quota', 'QuotaExceededError');
            writes++;
            raw = value;
        },
    };
    return {
        store,
        get writes() {
            return writes;
        },
        get reads() {
            return reads;
        },
        get raw() {
            return raw;
        },
        fail(value: boolean) {
            reject = value;
        },
        reopen: () => new NativePersonalOutbox(owner, store),
    };
};
export const noActivity = async () =>
    [] as { address: ActivityAddress; record: ActivityLocalRecord }[];
export const noHistory = async () => [] as HistoryRecord[];
export const activity = (db: NativePersonalOutbox, c = consent) =>
    new NativeActivityOutbox(db, c as ActivityReadConsent, noActivity);
export const history = (
    db: NativePersonalOutbox,
    c: HistoryReadConsent = consent
) => new NativeHistoryOutbox(db, c, noHistory);
export const historyList: HistoryState = {
    revision: 42,
    cleared: 0,
    items: Array.from({ length: 42 }, (_, index) => ({
        reference: { provider: 'xtream', kind: 'movie', id: String(index + 1) },
        snapshot: { title: 'SYNTHETIC_HISTORY_MIRROR_ONLY_' + index },
        revision: index + 1,
        removedAt: 0,
        removed: false,
        viewedAt: index + 1,
    })),
};
export const touch: HistoryOperation = {
    operationId: 'op-touch',
    deviceId: 'device',
    kind: 'touch',
    baseRevision: 42,
    reference: { provider: 'xtream', kind: 'movie', id: '42' },
    snapshot: { title: 'Touched only' },
    viewedAt: 1234,
};
