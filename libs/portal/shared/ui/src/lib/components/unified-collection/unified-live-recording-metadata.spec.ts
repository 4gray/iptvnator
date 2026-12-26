import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { RecordingsService } from '@iptvnator/services/recordings';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { createUnifiedLiveRecording } from './unified-live-recording-metadata';

function liveItem(
    overrides: Partial<UnifiedCollectionItem> = {}
): UnifiedCollectionItem {
    return {
        uid: 'm3u::playlist-1::channel-1',
        name: 'Recorded TV',
        contentType: 'live',
        sourceType: 'm3u',
        playlistId: 'playlist-1',
        playlistName: 'Demo playlist',
        tvgId: 'rec.tv',
        ...overrides,
    } as UnifiedCollectionItem;
}

function airingProgram(): EpgProgram {
    const now = Date.now();
    return {
        start: new Date(now - 600_000).toISOString(),
        stop: new Date(now + 600_000).toISOString(),
        channel: 'rec.tv',
        title: 'Recorded Show',
        desc: null,
        category: null,
    };
}

describe('createUnifiedLiveRecording', () => {
    const updatePrograms = jest.fn().mockResolvedValue(undefined);
    const activeItem = signal<UnifiedCollectionItem | null>(null);
    const timelinePrograms = signal<EpgProgram[]>([]);

    function create() {
        return TestBed.runInInjectionContext(() =>
            createUnifiedLiveRecording({
                activeItem,
                timelinePrograms,
                timelineChannelLogo: signal(''),
                epgOffsetMinutes: signal(0),
                progressTick: signal(0),
            })
        );
    }

    beforeEach(() => {
        updatePrograms.mockClear();
        activeItem.set(null);
        timelinePrograms.set([]);
        TestBed.configureTestingModule({
            providers: [
                { provide: RecordingsService, useValue: { updatePrograms } },
            ],
        });
    });

    it('describes no recording without an active item', () => {
        expect(create().metadata()).toBeNull();
    });

    it('snapshots the airing programme and the EPG key per source', () => {
        const recording = create();
        timelinePrograms.set([airingProgram()]);
        activeItem.set(liveItem({ logo: 'logo.png' }));

        expect(recording.metadata()).toEqual(
            expect.objectContaining({
                channelName: 'Recorded TV',
                channelLogoUrl: 'logo.png',
                playlistName: 'Demo playlist',
                sourceType: 'm3u',
                epgChannelId: 'rec.tv',
                sourceItemKey: 'm3u::playlist-1::channel-1',
                currentProgram: expect.objectContaining({
                    title: 'Recorded Show',
                }),
            })
        );

        activeItem.set(liveItem({ sourceType: 'xtream', xtreamId: 7 }));
        expect(recording.metadata()?.epgChannelId).toContain('7');
        activeItem.set(liveItem({ sourceType: 'xtream' }));
        expect(recording.metadata()?.epgChannelId).toBeUndefined();
        activeItem.set(liveItem({ sourceType: 'stalker', stalkerId: 9 }));
        expect(recording.metadata()?.epgChannelId).toContain('9');
        activeItem.set(liveItem({ sourceType: 'stalker' }));
        expect(recording.metadata()?.epgChannelId).toBeUndefined();
    });

    it('enriches a stopped recording only for the recorded selection', () => {
        const recording = create();
        const program = airingProgram();
        timelinePrograms.set([program]);
        activeItem.set(liveItem());
        const event = {
            targetPath: '/rec/unified.ts',
            startedAt: program.start,
            endedAt: program.stop,
            epgChannelId: 'rec.tv',
            sourceItemKey: 'm3u::playlist-1::channel-1',
        };

        recording.handleRecordingStopped({ ...event, sourceItemKey: 'other' });
        expect(updatePrograms).not.toHaveBeenCalled();

        recording.handleRecordingStopped(event);
        expect(updatePrograms).toHaveBeenCalledWith('/rec/unified.ts', [
            expect.objectContaining({ title: 'Recorded Show' }),
        ]);
    });
});
