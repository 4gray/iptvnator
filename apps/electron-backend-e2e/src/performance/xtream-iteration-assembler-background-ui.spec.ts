import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { XTREAM_SCENARIO_ID } from './xtream-benchmark-contract';
import { createXtreamAssemblerFixture } from './xtream-iteration-assembler.fixture';
import { assembleXtreamRawIteration } from './xtream-iteration-assembler';
import {
    summarizeXtreamUiActionSamples,
    type XtreamUiActionProbeResult,
} from './xtream-ui-action-probe';

describe('Xtream raw iteration assembler background UI evidence', () => {
    it('accepts actions during the download and the saves', () => {
        assert.doesNotThrow(() =>
            assembleXtreamRawIteration(
                createXtreamAssemblerFixture(XTREAM_SCENARIO_ID.BACKGROUND_UI)
            )
        );
    });

    it('rejects actions outside their part of the refresh', () => {
        const input = createXtreamAssemblerFixture(
            XTREAM_SCENARIO_ID.BACKGROUND_UI
        );
        const work = (operation: string) =>
            input.mainCapture.requests.filter(
                (request) => request.operation === operation
            );
        const deleteStart = Number(
            work('DB_DELETE_XTREAM_CONTENT')[0]?.workStartedEpochMs
        );
        const saves = work('DB_SAVE_CONTENT');
        const savingStart = Math.min(
            ...saves.map(({ workStartedEpochMs }) => Number(workStartedEpochMs))
        );
        const savingEnd = Math.max(
            ...saves.map(({ workEndedEpochMs }) => Number(workEndedEpochMs))
        );
        const background = input.terminal.backgroundProbe;
        assert.ok(background);
        const original = uiResult(background).samples;
        const withSamples = (
            moves: Readonly<Partial<Record<number, readonly [number, number]>>>
        ) => {
            const samples = original.map((sample, index) => {
                const [startEpochMs, endEpochMs] = moves[index] ?? [
                    sample.startEpochMs,
                    sample.endEpochMs,
                ];
                return {
                    ...sample,
                    endEpochMs,
                    latencyMs: endEpochMs - startEpochMs,
                    startEpochMs,
                };
            });
            return {
                ...input,
                terminal: {
                    ...input.terminal,
                    backgroundProbe: {
                        ...background,
                        completedEpochMs: Number(samples.at(-1)?.endEpochMs),
                        result: {
                            ...summarizeXtreamUiActionSamples(samples),
                            dashboardPaintVisibility: 'visible-without-overlay',
                            samples,
                        },
                    },
                },
            };
        };
        assert.doesNotThrow(() => assembleXtreamRawIteration(withSamples({})));

        for (const moves of [
            // Every action after the download.
            {
                0: [deleteStart, deleteStart + 0.1],
                1: [deleteStart + 0.2, deleteStart + 0.3],
                2: [deleteStart + 0.4, deleteStart + 0.5],
            },
            // The sort before the first save.
            { 3: [savingStart - 0.2, savingStart - 0.1] },
            // The search after the last save.
            { 4: [savingEnd - 0.1, savingEnd + 0.1] },
        ] as const) {
            assert.throws(
                () => assembleXtreamRawIteration(withSamples(moves)),
                /xtream-iteration-assembly-invalid/
            );
        }
    });

    it('rejects overlapping samples', () => {
        const input = createXtreamAssemblerFixture(
            XTREAM_SCENARIO_ID.BACKGROUND_UI
        );
        const background = input.terminal.backgroundProbe;
        assert.ok(background);
        const samples = uiResult(background).samples.map(
            (sample, index, all) => {
                if (index !== 1) return sample;
                const previous = all[0];
                assert.ok(previous);
                const startEpochMs = previous.endEpochMs - 0.1;
                return {
                    ...sample,
                    latencyMs: sample.endEpochMs - startEpochMs,
                    startEpochMs,
                };
            }
        );
        const summary = summarizeXtreamUiActionSamples(samples);

        assert.throws(
            () =>
                assembleXtreamRawIteration({
                    ...input,
                    terminal: {
                        ...input.terminal,
                        backgroundProbe: {
                            ...background,
                            result: {
                                ...summary,
                                dashboardPaintVisibility:
                                    'visible-without-overlay',
                                samples,
                            },
                        },
                    },
                }),
            /xtream-iteration-assembly-invalid/
        );
    });
});

// The background-UI fixture builds its probe result from the UI action probe;
// the terminal evidence type erases it to unknown.
function uiResult(background: {
    readonly result: unknown;
}): XtreamUiActionProbeResult {
    return background.result as XtreamUiActionProbeResult;
}
