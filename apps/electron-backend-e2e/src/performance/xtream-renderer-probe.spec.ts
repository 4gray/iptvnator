import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { XTREAM_SCENARIO_ID } from './xtream-benchmark-contract';

interface ProbeModule {
    XTREAM_RENDERER_STATE_KEY?: string;
    assertCompleteXtreamRendererProbe?: (value: unknown) => void;
    assertXtreamBackgroundRefreshActive?: (page: unknown) => Promise<void>;
    waitForXtreamRefreshSaving?: (page: unknown) => Promise<void>;
    beginXtreamRendererOperation?: (page: unknown) => Promise<number>;
    installXtreamRendererProbe?: (
        page: unknown,
        options: {
            readonly scenarioId: string;
            readonly sourceTitle: string;
        }
    ) => Promise<void>;
    recordXtreamRendererHeartbeat?: (
        page: unknown,
        deadlineEpochMs: number
    ) => Promise<number>;
    stopXtreamRendererProbe?: (page: unknown) => Promise<unknown>;
    waitForXtreamRendererTerminal?: (page: unknown) => Promise<void>;
}

const probeUrl = new URL('./xtream-renderer-probe.ts', import.meta.url);
const modulePromise = import(probeUrl.href)
    .then((module) => module as unknown as ProbeModule)
    .catch(() => null);

test('exports the fail-closed Xtream renderer probe lifecycle', async () => {
    const module = await modulePromise;

    assert.ok(module, 'Xtream renderer probe module must exist');
    assert.equal(typeof module.XTREAM_RENDERER_STATE_KEY, 'string');
    assert.equal(typeof module.installXtreamRendererProbe, 'function');
    assert.equal(typeof module.beginXtreamRendererOperation, 'function');
    assert.equal(typeof module.recordXtreamRendererHeartbeat, 'function');
    assert.equal(typeof module.waitForXtreamRendererTerminal, 'function');
    assert.equal(typeof module.stopXtreamRendererProbe, 'function');
    assert.equal(typeof module.assertCompleteXtreamRendererProbe, 'function');
    assert.equal(typeof module.waitForXtreamRefreshSaving, 'function');
    assert.equal(typeof module.assertXtreamBackgroundRefreshActive, 'function');
});

test('passively correlates the driver-owned cancel click with live DB progress', () => {
    const source = readFileSync(probeUrl, 'utf8');

    assert.match(source, /RENDERER_PERFORMANCE_PHASE_HOOK_KEY/);
    assert.match(source, /onDbOperationEvent/);
    assert.doesNotMatch(source, /event\.error/);
    assert.match(source, /Math\.max\(\s*100,[\s\S]*Math\.floor/);
    assert.match(source, /workspace-loading-overlay__action/);
    assert.match(source, /addEventListener\('click'/);
    assert.doesNotMatch(source, /\.click\(\)/);
    assert.match(source, /Math\.min\(/);
    assert.match(source, /requestAnimationFrame/);
    assert.match(source, /longtask/);
});

test('requires a final store marker, DOM gate, and two rendered frames', () => {
    const source = readFileSync(probeUrl, 'utf8');

    assert.match(source, /store\.xtream-import-terminal/);
    assert.match(source, /duplicate-store-terminal/);
    assert.match(source, /store\.xtream-delete-row/);
    assert.match(source, /workspace-loading-overlay/);
    assert.match(source, /xtream-content-gate/);
    assert.match(source, /catalog/);
    assert.match(source, /paintFrameCount/);
    assert.match(source, />=\s*2/);
});

test('records every elapsed fixed-grid heartbeat deadline in one renderer delivery', async () => {
    const module = await modulePromise;
    assert.ok(module?.recordXtreamRendererHeartbeat);
    assert.ok(module.XTREAM_RENDERER_STATE_KEY);
    const performanceDescriptor = Object.getOwnPropertyDescriptor(
        globalThis,
        'performance'
    );
    const target = globalThis as unknown as Record<string, unknown>;
    const stateKey = module.XTREAM_RENDERER_STATE_KEY;
    const page = {
        evaluate: async (
            callback: (argument: unknown) => unknown,
            argument: unknown
        ) => callback(argument),
    };
    target[stateKey] = {
        heartbeatDelaysMs: [],
        operationStartEpochMs: 100,
        terminalEpochMs: null,
    };
    Object.defineProperty(globalThis, 'performance', {
        configurable: true,
        value: { now: () => 251, timeOrigin: 0 },
    });

    try {
        const nextDeadline = await module.recordXtreamRendererHeartbeat(
            page,
            150
        );
        assert.equal(nextDeadline, 300);
        assert.deepEqual(
            (
                target[stateKey] as {
                    heartbeatDelaysMs: number[];
                }
            ).heartbeatDelaysMs,
            [101, 51, 1]
        );
    } finally {
        delete target[stateKey];
        restoreGlobal('performance', performanceDescriptor);
    }
});

test('rejects incomplete and internally inconsistent terminal evidence', async () => {
    const module = await modulePromise;
    assert.ok(module?.assertCompleteXtreamRendererProbe);
    const valid = completeProbe();

    assert.doesNotThrow(() =>
        module.assertCompleteXtreamRendererProbe?.(valid)
    );
    assert.throws(
        () =>
            module.assertCompleteXtreamRendererProbe?.({
                ...valid,
                terminalEpochMs: null,
            }),
        /xtream-renderer-probe-incomplete/
    );
    assert.throws(
        () =>
            module.assertCompleteXtreamRendererProbe?.({
                ...valid,
                uiPaintedEpochMs: 90,
            }),
        /xtream-renderer-probe-incomplete/
    );
});

test('keeps the refresh active from its start until the third section is saved', async () => {
    const module = await modulePromise;
    const assertRefreshActive = module?.assertXtreamBackgroundRefreshActive;
    assert.ok(assertRefreshActive);
    assert.ok(module?.XTREAM_RENDERER_STATE_KEY);
    const stateKey = module.XTREAM_RENDERER_STATE_KEY;
    const target = globalThis as unknown as Record<string, unknown>;
    const page = {
        evaluate: async (
            callback: (argument: unknown) => unknown,
            argument: unknown
        ) => callback(argument),
    };
    const deleted = ['delete-xtream-content', 'completed'] as const;
    const saved = ['save-content', 'completed'] as const;
    try {
        for (const events of [[], [deleted], [deleted, saved, saved]]) {
            target[stateKey] = backgroundRefreshState(events);
            await assert.doesNotReject(() => assertRefreshActive(page));
        }
        for (const state of [
            backgroundRefreshState([deleted, saved, saved, saved]),
            backgroundRefreshState([deleted, deleted]),
            backgroundRefreshState([deleted, ['save-content', 'error']]),
            { ...backgroundRefreshState([]), terminalEpochMs: 200 },
            { ...backgroundRefreshState([]), operationStartEpochMs: 0 },
        ]) {
            target[stateKey] = state;
            await assert.rejects(
                () => assertRefreshActive(page),
                /xtream-background-refresh-not-active/
            );
        }
    } finally {
        delete target[stateKey];
    }
});

function completeProbe(): Record<string, unknown> {
    return {
        cancellationClickEpochMs: null,
        cancelEligibleProgressEpochMs: null,
        dbCancellationTerminalEpochMs: null,
        dbOperationEvents: [],
        domReadyEpochMs: 150,
        frameGapsMs: [16],
        heartbeatDelaysMs: [2],
        invalidReason: null,
        longTasksMs: [],
        operationStartEpochMs: 100,
        performancePhaseEvents: [
            {
                boundary: 'end',
                epochMs: 140,
                monotonicMs: 40,
                outcome: 'success',
                phase: 'store.xtream-import-terminal',
                phaseId: 'terminal-1',
                schemaVersion: 1,
            },
        ],
        routeReadyEpochMs: 120,
        scenarioId: XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE,
        storeTerminalEpochMs: 140,
        terminalEpochMs: 160,
        uiPaintedEpochMs: 160,
    };
}

function backgroundRefreshState(
    events: readonly (readonly [string, string])[]
): Record<string, unknown> {
    return {
        dbOperationEvents: events.map(([operation, status]) => ({
            operation,
            status,
        })),
        invalidReason: null,
        operationStartEpochMs: 100,
        scenarioId: XTREAM_SCENARIO_ID.BACKGROUND_UI,
        terminalEpochMs: null,
    };
}

function restoreGlobal(
    key: string,
    descriptor: PropertyDescriptor | undefined
): void {
    if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
    } else {
        Reflect.deleteProperty(globalThis, key);
    }
}
