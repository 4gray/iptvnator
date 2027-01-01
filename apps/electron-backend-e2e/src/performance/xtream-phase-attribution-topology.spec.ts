import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    attributeXtreamPhases,
    XTREAM_ATTRIBUTION_PHASE as PHASE,
} from './xtream-phase-attribution';
import { scenarioCapture } from './xtream-phase-attribution.fixtures';
import { XTREAM_SCENARIO_ID } from './xtream-benchmark-contract';

describe('Xtream phase attribution topology', () => {
    it('rejects impossible store, refresh, cancel-cleanup, and delete topology', () => {
        const initial = scenarioCapture(
            XTREAM_SCENARIO_ID.INITIAL_IMPORT_LARGE
        );
        const refresh = scenarioCapture(XTREAM_SCENARIO_ID.REFRESH_LARGE);
        const cancel = scenarioCapture(XTREAM_SCENARIO_ID.CANCEL_IMPORT);
        const deletion = scenarioCapture(XTREAM_SCENARIO_ID.DELETE_LARGE);
        const phaseStart = (
            capture: typeof initial,
            phase: string,
            correlationId: string
        ) =>
            Number(
                capture.events.find(
                    (event) =>
                        event.boundary === 'start' &&
                        event.phase === phase &&
                        event.correlationId === correlationId
                )?.epochMs
            );
        const candidates = [
            {
                ...initial,
                events: movePair(
                    initial.events,
                    PHASE.STORE_IMPORT_TERMINAL,
                    'store-terminal',
                    102
                ),
            },
            {
                ...initial,
                events: movePair(
                    initial.events,
                    PHASE.STORE_PUBLISH_VOD,
                    'store-vod',
                    phaseStart(
                        initial,
                        PHASE.STORE_PUBLISH_LIVE,
                        'store-live'
                    ) + 2
                ),
            },
            ...(
                [
                    // Saved before the old catalog is gone.
                    [
                        PHASE.SQLITE_XTREAM_DELETE_WRITE_TRANSACTIONS,
                        'refresh-delete',
                        PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
                        'content-save-0',
                    ],
                    // Deleted before the last download finished.
                    [
                        PHASE.RESPONSE_READY,
                        'provider-content-2',
                        PHASE.SQLITE_XTREAM_DELETE_WRITE_TRANSACTIONS,
                        'refresh-delete',
                    ],
                    // A section requested before the previous one arrived.
                    [
                        PHASE.RESPONSE_READY,
                        'provider-category-0',
                        PHASE.NETWORK_TOTAL,
                        'provider-category-1',
                    ],
                    // The source opened before the last section was saved.
                    [
                        PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
                        'content-save-2',
                        PHASE.NETWORK_TOTAL,
                        'provider-account-route',
                    ],
                ] as const
            ).map(([phase, id, laterPhase, laterId]) => ({
                ...refresh,
                events: movePair(
                    refresh.events,
                    phase,
                    id,
                    phaseStart(refresh, laterPhase, laterId) + 0.5
                ),
            })),
            {
                ...cancel,
                events: movePair(
                    cancel.events,
                    PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
                    'cache-clear-live',
                    102
                ),
            },
            {
                ...cancel,
                events: movePair(
                    cancel.events,
                    PHASE.CANCEL_SESSION,
                    'cancel-session',
                    phaseStart(
                        cancel,
                        PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
                        'content-save-vod'
                    ) - 2
                ),
            },
            {
                ...deletion,
                events: movePair(
                    deletion.events,
                    PHASE.STORE_DELETE_ROW,
                    'delete-store',
                    102
                ),
                uiPaintEpochMs: deletion.terminalEpochMs - 1,
            },
        ];

        for (const candidate of candidates) {
            assert.throws(
                () => attributeXtreamPhases(candidate),
                /invalid Xtream phase capture/
            );
        }
    });

    it('accepts sub-millisecond skew between renderer and worker clocks, but no more', () => {
        const refresh = scenarioCapture(XTREAM_SCENARIO_ID.REFRESH_LARGE);
        const publish = refresh.events.find(
            ({ phase }) => phase === PHASE.STORE_PUBLISH_CATEGORIES
        );
        assert.ok(publish);
        const readEndEpochMs = Math.max(
            ...refresh.events
                .filter(
                    ({ boundary, phase }) =>
                        boundary === 'end' &&
                        phase === PHASE.SQLITE_CATEGORIES_READ
                )
                .map(({ epochMs }) => epochMs)
        );
        const publishedAt = (epochMs: number) => ({
            ...refresh,
            events: movePair(
                refresh.events,
                PHASE.STORE_PUBLISH_CATEGORIES,
                publish.correlationId,
                epochMs
            ),
        });

        assert.doesNotThrow(() =>
            attributeXtreamPhases(publishedAt(readEndEpochMs - 0.04))
        );
        assert.throws(
            () => attributeXtreamPhases(publishedAt(readEndEpochMs - 1.01)),
            /invalid Xtream phase capture/
        );
    });
});

function movePair(
    events: ReturnType<typeof scenarioCapture>['events'],
    phase: string,
    correlationId: string,
    startEpochMs: number
) {
    return events.map((event) =>
        event.phase === phase && event.correlationId === correlationId
            ? {
                  ...event,
                  epochMs:
                      startEpochMs +
                      (event.boundary === 'end' ? Number(event.durationMs) : 0),
              }
            : event
    );
}
