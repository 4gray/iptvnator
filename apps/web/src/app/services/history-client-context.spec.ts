import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import type { HistoryScope } from '@iptvnator/shared/interfaces/history-sync';
import { createHistoryClientContext } from './history-client-context';
import { historyContextsKey } from './history-contexts-key';

afterEach(() => {
    localStorage.clear();
    setActivePersonalScope('shared');
});

it('reads the captured profile cache again after another tab adds contexts, even after retirement', () => {
    const owner = 'profile:11111111-1111-4111-8111-111111111111' as const;
    const key = historyContextsKey('synthetic-instance', owner);
    const scope: HistoryScope = {
        instanceId: 'synthetic-instance',
        sourceId: 'source',
        sourceIncarnation: 'first',
        provider: 'xtream',
        personalScope: owner,
    };
    setActivePersonalScope(owner);
    localStorage.setItem(key, JSON.stringify([scope]));
    const context = createHistoryClientContext(
        'synthetic-instance',
        owner,
        () => 'synthetic-instance'
    );
    const extra = { ...scope, sourceId: 'other-tab-source' };
    localStorage.setItem(
        key,
        JSON.stringify([scope, extra, null, { malformed: true }])
    );
    setActivePersonalScope('shared');
    expect(context.storedContexts()).toEqual([scope, extra]);
    localStorage.setItem(key, 'synthetic malformed JSON');
    expect(context.storedContexts()).toEqual([]);
    localStorage.setItem(key, JSON.stringify({ malformed: true }));
    expect(context.storedContexts()).toEqual([]);

    const householdKey = historyContextsKey('synthetic-instance', 'shared');
    localStorage.setItem(
        householdKey,
        JSON.stringify([{ ...scope, personalScope: 'shared' }])
    );
    context.forgetDeletedProfile();
    expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(householdKey)).not.toBeNull();
});
