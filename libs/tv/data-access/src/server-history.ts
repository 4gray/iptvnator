import {
    assertHistoryState,
    historyScopeKey,
    parseHistoryScope,
    type HistoryScope,
    type HistoryState,
} from '@iptvnator/shared/interfaces/history-sync';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { Source } from '@iptvnator/tv/util';
import { sameLibrarySource } from './library-sources';
import type { ServerLibrary } from './library';

function expectedScope(
    context: unknown,
    source: Source,
    instanceId: string,
    personalScope: PersonalScope
) {
    const scope = parseHistoryScope({
        ...(context as object),
        instanceId,
        personalScope,
    });
    if (
        scope.sourceId !== source.libraryId ||
        scope.provider !== source.provider
    )
        throw new Error('History source changed.');
    return scope;
}

/** The history incarnation shares favorites' scope, independently of playback activity. */
export async function readVerifiedServerHistory(
    client: Pick<
        ServerLibrary,
        'supportsHistory' | 'historyContext' | 'activitySource' | 'historyState'
    >,
    source: Source,
    instanceId: string,
    personalScope: PersonalScope,
    signal: AbortSignal,
    coalesceRead = false
): Promise<{ scope: HistoryScope; state: HistoryState }> {
    if (
        !source.libraryId ||
        source.provider !== 'xtream' ||
        !(await client.supportsHistory(signal))
    )
        throw new Error('Server history unavailable.');
    const check = () => {
        if (signal.aborted) throw new Error('History request cancelled.');
    };
    const scope = expectedScope(
        await client.historyContext(source.libraryId, signal),
        source,
        instanceId,
        personalScope
    );
    const remote = await client.activitySource(
        source.libraryId,
        signal,
        coalesceRead
    );
    if (
        remote.libraryId !== source.libraryId ||
        !sameLibrarySource(source, remote) ||
        source.password !== remote.password
    )
        throw new Error('History source changed.');
    check();
    const response = (await client.historyState(
        source.libraryId,
        personalScope,
        signal
    )) as { scope: HistoryScope; state: HistoryState };
    if (
        historyScopeKey(response?.scope) !== historyScopeKey(scope) ||
        !Array.isArray(response?.state?.items) ||
        response.state.items.length > 10000
    )
        throw new Error('History scope mismatch.');
    assertHistoryState(response.state);
    if (
        response.state.items.some(
            (item) => item.reference.provider !== scope.provider
        )
    )
        throw new Error('History provider mismatch.');
    const final = expectedScope(
        await client.historyContext(source.libraryId, signal),
        source,
        instanceId,
        personalScope
    );
    check();
    if (historyScopeKey(final) !== historyScopeKey(scope))
        throw new Error('History source changed.');
    return { scope, state: response.state };
}

export async function readServerHistory(
    ...args: Parameters<typeof readVerifiedServerHistory>
): Promise<HistoryState> {
    return (await readVerifiedServerHistory(...args)).state;
}
