import {
    XTREAM_SCENARIO_ID,
    type XtreamControlState,
    type XtreamLedgerEntry,
    type XtreamOccurrence,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';

/** Content follows the opened section: a new source opens on VOD. */
const FULL_ACTIONS = [
    'get_account_info',
    'get_live_categories',
    'get_vod_categories',
    'get_series_categories',
    'get_vod_streams',
    'get_live_streams',
    'get_series',
] as const;
const CATEGORY_ACTIONS = FULL_ACTIONS.slice(1, 4);

interface ExpectedAction {
    readonly action: string;
    readonly count: number;
}

interface RequestLifecycle {
    readonly arrived: number;
    readonly responded: number;
}

export function assertXtreamScenarioObservations(
    scenarioId: XtreamScenarioId,
    state: XtreamControlState
): void {
    const expected = expectedActions(scenarioId, state);
    if (
        state.occurrences.length !== expected.length ||
        state.ledger.length !==
            expected.reduce((total, entry) => total + entry.count * 2, 0)
    ) {
        throw new Error('action cardinality');
    }

    const lifecycle = new Map<string, readonly RequestLifecycle[]>();
    for (const expectedAction of expected) {
        const occurrences = state.occurrences.filter(
            (entry) => entry.action === expectedAction.action
        );
        const entries = state.ledger.filter(
            (entry) => entry.action === expectedAction.action
        );
        if (
            occurrences.length !== 1 ||
            !isExpectedOccurrence(occurrences[0], expectedAction.count) ||
            entries.length !== expectedAction.count * 2
        ) {
            throw new Error('action occurrence');
        }

        const requests = Array.from(
            { length: expectedAction.count },
            (_, index) => requestLifecycle(entries, state.epoch, index + 1)
        );
        assertOccurrenceStartOrder(requests);
        lifecycle.set(expectedAction.action, requests);
    }
    if (
        state.occurrences.some(
            (entry) => !expected.some(({ action }) => action === entry.action)
        ) ||
        state.ledger.some(
            (entry) => !expected.some(({ action }) => action === entry.action)
        )
    ) {
        throw new Error('unexpected action');
    }
    assertActionOrder(scenarioId, expected, lifecycle);
}

function expectedActions(
    scenarioId: XtreamScenarioId,
    state: XtreamControlState
): readonly ExpectedAction[] {
    if (scenarioId === XTREAM_SCENARIO_ID.DELETE_LARGE) return [];
    const actions =
        scenarioId === XTREAM_SCENARIO_ID.CANCEL_IMPORT
            ? FULL_ACTIONS.slice(0, 5)
            : scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI &&
                state.occurrences.some(
                    ({ action }) => action === 'get_vod_info'
                )
              ? // The dashboard hero asks for one film's details, unless the
                // journey leaves the dashboard first.
                [...FULL_ACTIONS, 'get_vod_info']
              : FULL_ACTIONS;
    return actions.map((action) => ({
        action,
        count:
            action === 'get_account_info' && !isInPlaceRefresh(scenarioId)
                ? 2
                : 1,
    }));
}

function isInPlaceRefresh(scenarioId: XtreamScenarioId): boolean {
    return (
        scenarioId === XTREAM_SCENARIO_ID.REFRESH_LARGE ||
        scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI
    );
}

function requestLifecycle(
    entries: readonly XtreamLedgerEntry[],
    epoch: number,
    occurrence: number
): RequestLifecycle {
    const requestEntries = entries.filter(
        (entry) => entry.occurrence === occurrence
    );
    const arrived = requestEntries.find((entry) => entry.status === 'arrived');
    const responded = requestEntries.find(
        (entry) => entry.status === 'responded'
    );
    if (
        requestEntries.length !== 2 ||
        !isExpectedLedger(arrived, epoch, occurrence) ||
        !isExpectedLedger(responded, epoch, occurrence) ||
        arrived.status !== 'arrived' ||
        responded.status !== 'responded' ||
        arrived.atMs > responded.atMs
    ) {
        throw new Error('action lifecycle');
    }
    return { arrived: arrived.atMs, responded: responded.atMs };
}

function assertOccurrenceStartOrder(
    requests: readonly RequestLifecycle[]
): void {
    for (let index = 1; index < requests.length; index += 1) {
        if (
            (requests[index - 1]?.arrived ?? Number.POSITIVE_INFINITY) >
            (requests[index]?.arrived ?? Number.NEGATIVE_INFINITY)
        ) {
            throw new Error('occurrence start order');
        }
    }
}

function assertActionOrder(
    scenarioId: XtreamScenarioId,
    expected: readonly ExpectedAction[],
    lifecycle: ReadonlyMap<string, readonly RequestLifecycle[]>
): void {
    if (expected.length === 0) return;
    if (isInPlaceRefresh(scenarioId)) {
        assertInPlaceRefreshOrder(lifecycle);
        return;
    }
    const account = lifecycle.get('get_account_info')?.at(-1);
    const liveCategory = lifecycle.get(CATEGORY_ACTIONS[0])?.[0];
    const vodCategory = lifecycle.get(CATEGORY_ACTIONS[1])?.[0];
    const seriesCategory = lifecycle.get(CATEGORY_ACTIONS[2])?.[0];
    const vod = lifecycle.get('get_vod_streams')?.[0];
    if (
        !account ||
        !liveCategory ||
        !vodCategory ||
        !seriesCategory ||
        account.responded >
            Math.min(
                liveCategory.arrived,
                vodCategory.arrived,
                seriesCategory.arrived
            ) ||
        !vod ||
        Math.max(
            liveCategory.responded,
            vodCategory.responded,
            seriesCategory.responded
        ) > vod.arrived
    ) {
        throw new Error('action order');
    }
    const live = lifecycle.get('get_live_streams')?.[0];
    const series = lifecycle.get('get_series')?.[0];
    if (
        (live && vod.responded > live.arrived) ||
        (series && (!live || live.responded > series.arrived))
    ) {
        throw new Error('content order');
    }
}

/** Sections in turn, each with both requests, then the opened source. */
function assertInPlaceRefreshOrder(
    lifecycle: ReadonlyMap<string, readonly RequestLifecycle[]>
): void {
    let responded = Number.NEGATIVE_INFINITY;
    for (const actions of [
        ['get_vod_categories', 'get_vod_streams'],
        ['get_live_categories', 'get_live_streams'],
        ['get_series_categories', 'get_series'],
        ['get_account_info'],
    ]) {
        const requests = actions.flatMap(
            (action) => lifecycle.get(action) ?? []
        );
        if (
            requests.length !== actions.length ||
            requests.some(({ arrived }) => arrived < responded)
        ) {
            throw new Error('refresh order');
        }
        responded = Math.max(...requests.map((request) => request.responded));
    }
}

function isExpectedOccurrence(
    value: XtreamOccurrence | undefined,
    count: number
): boolean {
    return (
        value?.scenario === 'performance-100k' &&
        value.transport === 'direct' &&
        value.categoryId === 'all' &&
        value.count === count
    );
}

function isExpectedLedger(
    value: XtreamLedgerEntry | undefined,
    epoch: number,
    occurrence: number
): value is XtreamLedgerEntry {
    return (
        value?.scenario === 'performance-100k' &&
        value.transport === 'direct' &&
        value.categoryId === 'all' &&
        value.epoch === epoch &&
        value.occurrence === occurrence
    );
}
