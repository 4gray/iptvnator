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
