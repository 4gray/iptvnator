import { TestBed } from '@angular/core/testing';
import {
    EPG_RUNTIME_BACKEND,
    EpgPreferencesService,
} from '@iptvnator/services';
import type { EpgRuntimeBackend } from '@iptvnator/shared/interfaces';
import { EpgRuntimeBridgeService } from './epg-runtime-bridge.service';

describe('EPG calls on a selected runtime', () => {
    const original = window.electron;
    afterEach(() => {
        window.electron = original;
        TestBed.resetTestingModule();
    });

    it('resolves pending schedule, batch and metadata lookups after loading preferences', async () => {
        const retired = jest.fn().mockResolvedValue({});
        let backend: EpgRuntimeBackend = {
            getChannelPrograms: retired,
            getCurrentProgramsBatch: retired,
            getEpgChannelMetadata: retired,
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: EPG_RUNTIME_BACKEND, useValue: () => backend },
            ],
        });
        const preferences = TestBed.inject(EpgPreferencesService);
        const bridge = TestBed.inject(EpgRuntimeBridgeService);
        preferences.beginLoad();
        const results = Promise.all([
            bridge.getChannelPrograms('channel'),
            bridge.getCurrentProgramsBatch(['channel']),
            bridge.getChannelMetadata(['channel']),
        ]);
        const batch = jest.fn().mockResolvedValue({ channel: null });
        backend = { getCurrentProgramsBatch: batch };
        await preferences.apply(true);
        expect(await results).toEqual([null, { channel: null }, null]);
        expect(retired).not.toHaveBeenCalled();
        expect(batch.mock.contexts[0]).toBe(backend);
    });

    it.each([undefined, {}])(
        'drops queued imports and lookups when the selected guide disappears during hydration (%p)',
        async (replacement) => {
            const retired = jest.fn();
            let backend: EpgRuntimeBackend | undefined = {
                fetchEpg: retired,
                forceFetchEpg: retired,
                clearEpgData: retired,
                clearEpgDataForSource: retired,
                getChannelPrograms: retired,
                getCurrentProgramsBatch: retired,
                getEpgChannelMetadata: retired,
                checkEpgFreshness: retired,
                getEpgProgramsForChannels: retired,
                getEpgProgramCoverage: retired,
                searchEpgPrograms: retired,
                getEpgMapping: retired,
                getEpgMappingsBatch: retired,
                setEpgMapping: retired,
                deleteEpgMapping: retired,
                searchEpgChannels: retired,
            };
            TestBed.configureTestingModule({
                providers: [
                    { provide: EPG_RUNTIME_BACKEND, useValue: () => backend },
                ],
            });
            const preferences = TestBed.inject(EpgPreferencesService);
            const bridge = TestBed.inject(EpgRuntimeBridgeService);
            const guide = { channelIds: ['station'], fromMs: 1, toMs: 2 };
            const url = 'https://guide.test/one';
            preferences.beginLoad();
            const requests = [
                bridge.fetchEpg([url]),
                bridge.forceFetchEpg(url),
                bridge.checkFreshness([url]),
                bridge.getChannelPrograms('station'),
                bridge.getChannelMetadata(guide.channelIds),
                bridge.getCurrentProgramsBatch(guide.channelIds),
                bridge.getProgramsForChannels(guide),
                bridge.getProgramCoverage(guide),
                bridge.searchPrograms('Show'),
                bridge.getEpgMapping('station'),
                bridge.getEpgMappingsBatch(guide.channelIds),
                bridge.searchEpgChannels('Station'),
            ];
            backend = replacement;
            await preferences.apply(true);
            expect(await Promise.all(requests)).toEqual(
                requests.map(() => null)
            );
            expect(retired).not.toHaveBeenCalled();
        }
    );

    it('keeps playlist mapping reads and writes on the selected backend, including optional batch support', async () => {
        const mapping = {
            id: 1,
            channelKey: 'key',
            epgChannelId: 'station',
            playlistId: 'list',
        };
        const station = {
            id: 'station',
            displayName: 'Station',
            iconUrl: null,
        };
        const getEpgMappingsBatch = jest
            .fn()
            .mockResolvedValue({ key: 'station' });
        const backend = {
            getEpgMapping: jest.fn().mockResolvedValue(mapping),
            setEpgMapping: jest.fn().mockResolvedValue({ success: true }),
            deleteEpgMapping: jest.fn().mockResolvedValue({ success: true }),
            searchEpgChannels: jest.fn().mockResolvedValue([station]),
            getEpgChannelMetadata: jest.fn().mockResolvedValue({ station }),
        };
        const desktop = jest.fn();
        window.electron = {
            getEpgMappingsBatch: desktop,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            providers: [
                { provide: EPG_RUNTIME_BACKEND, useValue: () => backend },
            ],
        });
        const bridge = TestBed.inject(EpgRuntimeBridgeService);
        expect(await bridge.getEpgMappingsBatch(['key'])).toBeNull();
        expect(desktop).not.toHaveBeenCalled();
        Object.assign(backend, { getEpgMappingsBatch });
        expect(await bridge.searchEpgChannels('Sta', 3)).toEqual([station]);
        expect(backend.searchEpgChannels).toHaveBeenCalledWith('Sta', 3);
        expect(await bridge.getChannelMetadata(['station'])).toEqual({
            station,
        });
        expect(backend.getEpgChannelMetadata).toHaveBeenCalledWith(['station']);
        expect(await bridge.setEpgMapping('key', 'station', 'list')).toEqual({
            success: true,
        });
        expect(backend.setEpgMapping).toHaveBeenCalledWith(
            'key',
            'station',
            'list'
        );
        expect(await bridge.getEpgMapping('key')).toEqual(mapping);
        expect(backend.getEpgMapping).toHaveBeenCalledWith('key');
        expect(await bridge.getEpgMappingsBatch(['key'])).toEqual({
            key: 'station',
        });
        expect(getEpgMappingsBatch.mock.contexts[0]).toBe(backend);
        expect(await bridge.deleteEpgMapping('key')).toEqual({ success: true });
        expect(backend.deleteEpgMapping).toHaveBeenCalledWith('key');
    });

    it('preserves receiver, cancellation ID, time and scoping without crossing runtimes', async () => {
        const desktop = jest.fn();
        window.electron = {
            getChannelPrograms: desktop,
        } as unknown as typeof window.electron;
        let backend: EpgRuntimeBackend | undefined;
        TestBed.configureTestingModule({
            providers: [
                { provide: EPG_RUNTIME_BACKEND, useValue: () => backend },
            ],
        });
        const bridge = TestBed.inject(EpgRuntimeBridgeService);
        expect(await bridge.getChannelPrograms('channel')).toBeNull();
        const getChannelPrograms = jest.fn().mockResolvedValue([]);
        const cancelEpgFetch = jest.fn().mockResolvedValue({ success: true });
        const onEpgProgress = jest.fn();
        backend = { getChannelPrograms, cancelEpgFetch, onEpgProgress };
        const options = { nowMs: 42, sourceUrls: ['https://guide.test/one'] };
        expect(await bridge.getChannelPrograms('channel', options)).toEqual([]);
        expect(getChannelPrograms).toHaveBeenCalledWith('channel', options);
        expect(getChannelPrograms.mock.contexts[0]).toBe(backend);
        const callback = jest.fn();
        bridge.onProgress(callback);
        expect(onEpgProgress).toHaveBeenCalledWith(callback);
        await bridge.cancelFetch(' guide ', 7);
        expect(cancelEpgFetch).toHaveBeenCalledWith('guide', 7);
        expect(cancelEpgFetch.mock.contexts[0]).toBe(backend);
        backend = undefined;
        expect(await bridge.cancelFetch('guide')).toBeNull();
        expect(await bridge.getChannelPrograms('channel')).toBeNull();
        expect(desktop).not.toHaveBeenCalled();
    });
});
