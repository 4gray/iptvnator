import { signal } from '@angular/core';
import type { RecordingItem } from '@iptvnator/services';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    buildDvrProgramSnapshot,
    findMatchingDvrRecording,
    findMatchingDvrRecordingId,
    findProgramDvrMatch,
    getDvrScheduleBoundaries,
} from './epg-dvr.utils';

function makeProgram(overrides: Partial<EpgProgram> = {}): EpgProgram {
    return {
        start: '2026-12-09T18:00:00.000Z',
        stop: '2026-12-09T19:00:00.000Z',
        channel: 'ch.one',
        title: 'Evening News',
        desc: 'Daily bulletin',
        category: 'News',
        ...overrides,
    };
}

function makeRecording(
    id: number,
    status: RecordingItem['status'],
    overrides: Partial<RecordingItem> = {}
): RecordingItem {
    return {
        id,
        status,
        filePath: status === 'scheduled' ? '' : `/recordings/${id}.ts`,
        channelName: 'Channel One',
        startedAt: '2026-12-09T18:00:00.000Z',
        fileAvailability: status === 'scheduled' ? 'missing' : 'available',
        ...overrides,
    };
}

describe('epg-dvr.utils', () => {
    it('computes UTC ISO-8601 boundaries applying EPG offset and unix timestamps', () => {
        const program = makeProgram({
            start: '2026-12-09T18:00:00Z',
            stop: '2026-12-09T19:00:00Z',
        });

        expect(getDvrScheduleBoundaries(program, 0)).toEqual({
            startMs: Date.parse('2026-12-09T18:00:00.000Z'),
            stopMs: Date.parse('2026-12-09T19:00:00.000Z'),
            scheduledStart: '2026-12-09T18:00:00.000Z',
            scheduledStop: '2026-12-09T19:00:00.000Z',
        });

        expect(getDvrScheduleBoundaries(program, 60)).toEqual({
            startMs: Date.parse('2026-12-09T19:00:00.000Z'),
            stopMs: Date.parse('2026-12-09T20:00:00.000Z'),
            scheduledStart: '2026-12-09T19:00:00.000Z',
            scheduledStop: '2026-12-09T20:00:00.000Z',
        });

        const unixProgram = makeProgram({
            start: 'invalid-date',
            stop: 'invalid-date',
            startTimestamp: Date.parse('2026-12-09T18:00:00Z') / 1000,
            stopTimestamp: Date.parse('2026-12-09T19:00:00Z') / 1000,
        });
        expect(getDvrScheduleBoundaries(unixProgram, -30)).toEqual({
            startMs: Date.parse('2026-12-09T17:30:00.000Z'),
            stopMs: Date.parse('2026-12-09T18:30:00.000Z'),
            scheduledStart: '2026-12-09T17:30:00.000Z',
            scheduledStop: '2026-12-09T18:30:00.000Z',
        });

        expect(
            getDvrScheduleBoundaries(
                makeProgram({
                    start: '2026-12-09T19:00:00Z',
                    stop: '2026-12-09T18:00:00Z',
                })
            )
        ).toBeNull();
    });

    it('builds programme snapshots with optional description', () => {
        expect(buildDvrProgramSnapshot(makeProgram())).toEqual({
            title: 'Evening News',
            description: 'Daily bulletin',
            start: '2026-12-09T18:00:00.000Z',
            stop: '2026-12-09T19:00:00.000Z',
        });
        expect(
            buildDvrProgramSnapshot(makeProgram({ desc: null }))
        ).not.toHaveProperty('description');
    });

    it('matches scheduled recordings accurately when epgOffsetMinutes !== 0', () => {
        const program = makeProgram({
            start: '2026-12-09T18:00:00Z',
            stop: '2026-12-09T19:00:00Z',
        });
        const scheduledWithOffset = makeRecording(10, 'scheduled', {
            playlistId: 'pl-1',
            epgChannelId: 'ch.one',
            scheduledStart: '2026-12-09T19:00:00.000Z',
            programStart: '2026-12-09T18:00:00Z',
        });

        expect(
            findMatchingDvrRecordingId(
                [scheduledWithOffset],
                program,
                { playlistId: 'pl-1', epgChannelId: 'ch.one' },
                60
            )
        ).toBe(10);

        // Fallback to recording.programStart when scheduledStart is absent
        const legacyScheduled = makeRecording(11, 'scheduled', {
            playlistId: 'pl-1',
            epgChannelId: 'ch.one',
            scheduledStart: undefined,
            programStart: '2026-12-09T18:00:00Z',
        });
        expect(
            findMatchingDvrRecordingId(
                [legacyScheduled],
                program,
                { playlistId: 'pl-1', epgChannelId: 'ch.one' },
                60
            )
        ).toBe(11);
    });

    it('respects sourceItemKey, normalized channelName, and ignores dvr-manual rows', () => {
        const program = makeProgram();
        const manual = makeRecording(1, 'recording', {
            recorderKind: 'dvr-manual',
            playlistId: 'pl-1',
            epgChannelId: 'ch.one',
            programStart: program.start,
        });
        const otherM3uCopy = makeRecording(2, 'scheduled', {
            playlistId: 'pl-1',
            epgChannelId: 'ch.one',
            channelName: 'Channel One',
            sourceItemKey: 'm3u:pl-1:1',
            scheduledStart: program.start,
        });
        const activeScheduled = makeRecording(3, 'recording', {
            recorderKind: 'dvr-scheduled',
            playlistId: 'pl-2',
            channelName: '  channel one ',
            scheduledStart: program.start,
        });

        expect(
            findMatchingDvrRecording(
                [manual, otherM3uCopy],
                program,
                {
                    playlistId: 'pl-1',
                    epgChannelId: 'ch.one',
                    sourceItemKey: 'm3u:pl-1:0',
                },
                0
            )
        ).toBeUndefined();

        expect(
            findMatchingDvrRecording(
                [manual, otherM3uCopy],
                program,
                {
                    playlistId: 'pl-1',
                    epgChannelId: 'ch.one',
                    sourceItemKey: 'm3u:pl-1:1',
                },
                0
            )?.id
        ).toBe(2);

        expect(
            findProgramDvrMatch(
                {
                    recordings: signal([manual, activeScheduled]),
                },
                makeProgram({ channel: '' }),
                { playlistId: 'pl-2', channelName: 'Channel One' },
                0
            )
        ).toEqual({
            recordingId: 3,
            isRecording: true,
        });
    });
});
