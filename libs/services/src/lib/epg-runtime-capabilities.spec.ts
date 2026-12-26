import { TestBed } from '@angular/core/testing';
import {
    EPG_RUNTIME_BACKEND_METHODS,
    type EpgRuntimeBackend,
    type EpgRuntimeBackendMethod,
} from '@iptvnator/shared/interfaces';
import { EPG_RUNTIME_BACKEND } from './epg-runtime-backend.token';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';

describe('XMLTV backend capabilities', () => {
    const host = window as unknown as { electron?: Record<string, unknown> };
    const original = host.electron;
    afterEach(() => {
        host.electron = original;
        TestBed.resetTestingModule();
    });

    it('keeps the default resolver live when the desktop preload changes', () => {
        host.electron = undefined;
        const resolve = TestBed.inject(EPG_RUNTIME_BACKEND);
        expect(resolve()).toBeUndefined();
        host.electron = { cancelEpgFetch: jest.fn() };
        expect(resolve()).toBe(host.electron);
        host.electron = undefined;
        expect(resolve()).toBeUndefined();
    });

    it('can select partial XMLTV in the browser independently of provider EPG', () => {
        host.electron = undefined;
        let backend: EpgRuntimeBackend | undefined;
        TestBed.configureTestingModule({
            providers: [
                { provide: EPG_RUNTIME_BACKEND, useValue: () => backend },
            ],
        });
        const runtime = TestBed.inject(RuntimeCapabilitiesService);
        expect(runtime.supportsProviderEpg).toBe(true);
        expect(runtime.supportsEpgCancel).toBe(false);
        backend = {
            cancelEpgFetch: jest.fn(),
            getEpgProgramsForChannels: jest.fn(),
        };
        expect(runtime.supportsEpgCancel).toBe(true);
        expect(runtime.supportsEpgProgress).toBe(false);
        expect(runtime.supportsEpgGuide).toBe(false);
        backend.getEpgProgramCoverage = jest.fn();
        expect(runtime.supportsEpgGuide).toBe(true);
        expect(runtime.supportsEpg).toBe(false);
        expect(runtime.isPwa).toBe(true);
        expect(runtime.supportsProviderCatchUp).toBe(false);
        backend = undefined;
        expect(runtime.supportsEpgGuide).toBe(false);
    });

    it('never fills in missing capabilities from a complete desktop bridge', () => {
        const all = Object.fromEntries(
            EPG_RUNTIME_BACKEND_METHODS.map((name) => [name, jest.fn()])
        );
        host.electron = all;
        let backend: EpgRuntimeBackend = { ...all };
        TestBed.configureTestingModule({
            providers: [
                { provide: EPG_RUNTIME_BACKEND, useValue: () => backend },
            ],
        });
        const runtime = TestBed.inject(RuntimeCapabilitiesService);
        const requirements = {
            supportsEpgImport: ['fetchEpg'],
            supportsEpgCancel: ['cancelEpgFetch'],
            supportsEpgProgress: ['onEpgProgress'],
            supportsEpgFilePicker: ['openEpgFileDialog'],
            supportsEpgProgramLookup: ['getChannelPrograms'],
            supportsEpgCurrentProgramBatch: ['getCurrentProgramsBatch'],
            supportsEpgChannelMetadata: ['getEpgChannelMetadata'],
            supportsEpgSourceFreshness: ['checkEpgFreshness'],
            supportsEpgDataManagement: [
                'forceFetchEpg',
                'clearEpgData',
                'clearEpgDataForSource',
            ],
            supportsEpgGuide: [
                'getEpgProgramsForChannels',
                'getEpgProgramCoverage',
            ],
            supportsEpgProgramSearch: ['searchEpgPrograms'],
            supportsEpgMapping: [
                'getEpgMapping',
                'setEpgMapping',
                'deleteEpgMapping',
                'searchEpgChannels',
            ],
        } satisfies Partial<
            Record<keyof RuntimeCapabilitiesService, EpgRuntimeBackendMethod[]>
        >;
        expect(runtime.supportsEpg).toBe(true);
        for (const key of Object.keys(
            requirements
        ) as (keyof typeof requirements)[]) {
            backend = { ...all };
            expect(runtime[key]).toBe(true);
            for (const method of requirements[key]) {
                backend = { ...all, [method]: false };
                expect(runtime[key]).toBe(false);
                expect(runtime.isElectron).toBe(true);
            }
        }
        backend = {};
        expect(runtime.supportsEpg).toBe(false);
    });
});
