import { IndexedDbHistoryStore } from '@iptvnator/shared/sync/history';
import {
    assertHistoryRecord,
    parseHistoryScope,
    type HistoryScope,
    type HistoryRecord,
} from '@iptvnator/shared/interfaces/history-sync';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
import type { HistoryReadConsent } from '@iptvnator/tv/util';
import { nativeOutbox } from './native-personal-outbox';
import { NativeHistoryOutbox } from './native-history-outbox';
import type { HistoryStore } from '@iptvnator/shared/interfaces/history-sync';

/** Keep consent generations physically separate; never replay an old namespace. */
export function tvHistoryStore(consent: HistoryReadConsent): HistoryStore {
    const outbox = nativeOutbox();
    if (outbox) return new NativeHistoryOutbox(outbox, consent);
    const assertScope = (value: HistoryScope) => {
        const scope = parseHistoryScope(value);
        if (
            scope.instanceId !== consent.instanceId ||
            (scope.personalScope ?? DEFAULT_PERSONAL_SCOPE) !== consent.scope ||
            scope.provider !== 'xtream'
        )
            throw new Error('History scope mismatch.');
    };
    return new IndexedDbHistoryStore(consent.instanceId, {
        namespace:
            'tv:' +
            JSON.stringify([consent.url, consent.scope, consent.generation]),
        assertScope,
        assertRecord: (scope: HistoryScope, record: HistoryRecord) => {
            assertScope(scope);
            assertHistoryRecord(scope, record);
            if (record.pending.some((p) => p.consent !== consent.generation))
                throw new Error('History consent mismatch.');
        },
    });
}
