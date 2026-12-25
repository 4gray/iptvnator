/* eslint-disable playwright/expect-expect -- These are Node assertion-based performance contract tests. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
    createXtreamIterationDefinitions,
    XTREAM_SCENARIO_ID,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';
import { iteration } from './xtream-benchmark-report.fixtures';
import { assertXtreamIterationResult } from './xtream-iteration-validity';
import type { XtreamRawIterationResult } from './xtream-summary-contract';
import { validXtreamWorkerRequestIdentity } from './xtream-worker-request-identity';

test('enforces producer-coherent request identities and source-to-worker chronology', () => {
    const raw = createRaw(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE);
    assert.doesNotThrow(() => assertXtreamIterationResult(raw));

    const correlated = request(raw, 'DB_GET_CATEGORIES');
    const nonApplicable = request(raw, 'DB_GET_APP_STATE');
    const requiredOperationId = request(raw, 'DB_SAVE_CONTENT');
    const receivedEpochMs = requireEpoch(correlated.requestReceivedEpochMs);

    assert.equal(
        validXtreamWorkerRequestIdentity({
            ...correlated,
            sourceEpochMs: receivedEpochMs + 0.006,
        }),
        true
    );
    assert.equal(
        validXtreamWorkerRequestIdentity({
            ...correlated,
            sourceEpochMs: receivedEpochMs + 1,
        }),
        false
    );

    assert.equal(nonApplicable.ipcCallId, null);
    assert.equal(nonApplicable.operationId, null);
    assert.equal(
        nonApplicable.operationIdUnavailableReason,
        'preload-performance-marker-not-applicable'
    );
    assert.equal(nonApplicable.sourceEpochMs, null);

    const invalidRequests = [
        replaceRequest(raw, correlated, {
            ipcCallId: null,
            operationIdUnavailableReason:
                'preload-performance-marker-not-applicable',
            sourceEpochMs: null,
        }),
        replaceRequest(raw, nonApplicable, {
            ipcCallId: 900_001,
            operationId: 'forged-operation',
            operationIdUnavailableReason: null,
            sourceEpochMs:
                requireEpoch(nonApplicable.requestReceivedEpochMs) - 1,
        }),
        replaceRequest(raw, requiredOperationId, {
            operationId: null,
            operationIdUnavailableReason:
                'preload-performance-marker-uncorrelated',
        }),
        replaceRequest(raw, correlated, {
            operationId: 'forged-operation',
            operationIdUnavailableReason: null,
        }),
        replaceRequest(raw, correlated, {
            sourceEpochMs: receivedEpochMs + 1,
        }),
    ];

    for (const requests of invalidRequests) {
        assert.throws(
            () => assertXtreamIterationResult(withRequests(raw, requests)),
            /invalid Xtream iteration/
        );
    }
});

test('binds the playlist delete to its producer operation', () => {
    const raw = createRaw(XTREAM_SCENARIO_ID.DELETE_LARGE);
    const [remove, ...others] = raw.databaseWorker.requests.evidence;
    assert.ok(remove?.operationId);
    assert.equal(others.length, 0);

    const missingIdentity = replaceRequest(raw, remove, {
        operationId: null,
        operationIdUnavailableReason: null,
    });
    assert.throws(
        () => assertXtreamIterationResult(withRequests(raw, missingIdentity)),
        /invalid Xtream iteration/
    );
});

test('requires producer IPC IDs to preserve per-producer source chronology', () => {
    const raw = createRaw(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE);
    const [first, second] = raw.databaseWorker.requests.evidence
        .filter(({ operation }) => operation === 'DB_SAVE_CONTENT')
        .sort(
            (left, right) => Number(left.ipcCallId) - Number(right.ipcCallId)
        );
    assert.ok(first && first.ipcCallId !== null);
    assert.ok(second && second.ipcCallId !== null);
    const firstId = first.ipcCallId;
    const secondId = second.ipcCallId;
    // Every call after the first moves later, in the request and its IPC span.
    const withLaterCalls = (
        delayMs: number,
        callId: (id: number) => number = (id) => id
    ) => {
        const rewrite = <
            T extends {
                readonly ipcCallId: number | null;
                readonly sourceEpochMs: number | null;
            },
        >(
            call: T
        ): T =>
            call.ipcCallId === null || call.sourceEpochMs === null
                ? call
                : {
                      ...call,
                      ipcCallId: callId(call.ipcCallId),
                      sourceEpochMs:
                          call.sourceEpochMs +
                          (call.ipcCallId > firstId ? delayMs : 0),
                  };
        return {
            ...withRequests(
                raw,
                raw.databaseWorker.requests.evidence.map(rewrite)
            ),
            phaseCapture: {
                ...raw.phaseCapture,
                ipcSpans: raw.phaseCapture.ipcSpans.map(rewrite),
            },
        };
    };

    assert.throws(
        () =>
            assertXtreamIterationResult(
                withLaterCalls(0.25, (id) =>
                    id === firstId ? secondId : id === secondId ? firstId : id
                )
            ),
        /invalid Xtream iteration/
    );
    // Gaps between IDs and equal source epochs are both valid.
    assert.doesNotThrow(() =>
        assertXtreamIterationResult(
            withLaterCalls(0.25, (id) => (id > firstId ? id + 100 : id))
        )
    );
    assert.doesNotThrow(() => assertXtreamIterationResult(withLaterCalls(0)));
});

test('does not let caller-owned evidence methods hide a missing populated delete identity', () => {
    const raw = createRaw(XTREAM_SCENARIO_ID.DELETE_LARGE);
    const pristine = raw.databaseWorker.requests.evidence;
    const populated = pristine.find(
        (candidate) =>
            candidate.operation === 'DB_DELETE_PLAYLIST' &&
            JSON.stringify(requestItemCounts(candidate)) ===
                JSON.stringify([100_100, 100_101])
    );
    assert.ok(populated);
    const forged = replaceRequest(raw, populated, {
        operationId: null,
        operationIdUnavailableReason: null,
    });
    const invoked: string[] = [];
    for (const method of ['filter', 'flatMap', 'map', 'some'] as const) {
        Object.defineProperty(forged, method, {
            configurable: true,
            value(...args: unknown[]) {
                invoked.push(method);
                return Reflect.apply(Array.prototype[method], pristine, args);
            },
        });
    }

    assert.throws(
        () => assertXtreamIterationResult(withRequests(raw, forged)),
        /invalid Xtream iteration/
    );
    assert.deepEqual(invoked, []);
});

test('requires the database-worker isolate heap to fit inside main-process RSS only', () => {
    const raw = createRaw(XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE);

    assert.throws(
        () =>
            assertXtreamIterationResult({
                ...raw,
                databaseWorker: {
                    ...raw.databaseWorker,
                    peakHeapUsedBytes: raw.main.peakRssBytes + 1,
                },
            }),
        /invalid Xtream iteration/
    );
    assert.doesNotThrow(() =>
        assertXtreamIterationResult({
            ...raw,
            databaseWorker: {
                ...raw.databaseWorker,
                peakExternalBytes: raw.main.peakRssBytes + 1,
            },
        })
    );
});

function createRaw(scenarioId: XtreamScenarioId): XtreamRawIterationResult {
    const definition = createXtreamIterationDefinitions(false).find(
        (candidate) => candidate.scenarioId === scenarioId
    );
    assert.ok(definition);
    return iteration(definition, 1);
}

function request(raw: XtreamRawIterationResult, operation: string) {
    const value = raw.databaseWorker.requests.evidence.find(
        (candidate) => candidate.operation === operation
    );
    assert.ok(value);
    return value;
}

function replaceRequest(
    raw: XtreamRawIterationResult,
    target: (typeof raw.databaseWorker.requests.evidence)[number],
    replacement: Partial<typeof target>
) {
    return raw.databaseWorker.requests.evidence.map((candidate) =>
        candidate === target ? { ...candidate, ...replacement } : candidate
    );
}

function withRequests(
    raw: XtreamRawIterationResult,
    evidence: typeof raw.databaseWorker.requests.evidence
): XtreamRawIterationResult {
    return {
        ...raw,
        databaseWorker: {
            ...raw.databaseWorker,
            requests: { ...raw.databaseWorker.requests, evidence },
        },
    };
}

function requireEpoch(value: number | null): number {
    assert.ok(value !== null);
    return value;
}

function requestItemCounts(
    request: XtreamRawIterationResult['databaseWorker']['requests']['evidence'][number]
): readonly (number | null)[] {
    return request.phaseEvents
        .filter(({ boundary }) => boundary === 'end')
        .map(({ metadata }) => metadata?.itemCount ?? null);
}
