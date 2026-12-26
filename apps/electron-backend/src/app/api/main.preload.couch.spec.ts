import {
    COUCH_HOME_PRESSED,
    COUCH_SET_ACTIVE,
    COUCH_START_DICTATION,
    COUCH_TUNE,
    COUCH_VOICE_PRESSED,
    type ElectronBridgeApi,
} from '@iptvnator/shared/interfaces';

const invoke = jest.fn();
const on = jest.fn();
const off = jest.fn();
let api: ElectronBridgeApi;

jest.mock('electron', () => ({
    contextBridge: {
        exposeInMainWorld: (_name: string, exposed: ElectronBridgeApi) => {
            api = exposed;
        },
    },
    ipcRenderer: {
        invoke,
        send: jest.fn(),
        sendSync: jest.fn().mockReturnValue(0),
        on,
        off,
        removeListener: jest.fn(),
    },
    webFrame: {
        getZoomLevel: jest.fn().mockReturnValue(0),
        setZoomLevel: jest.fn(),
    },
    webUtils: { getPathForFile: jest.fn() },
}));

describe('preload couch mode bridge', () => {
    beforeAll(async () => {
        Object.defineProperty(globalThis, 'document', {
            configurable: true,
            value: { readyState: 'complete' },
        });
        await import('./main.preload');
    });

    afterAll(() => {
        Reflect.deleteProperty(globalThis, 'document');
    });

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('sends a channel request to the main process', async () => {
        invoke.mockResolvedValueOnce(undefined);

        await api.tuneCouchChannel?.({ number: 12 });

        expect(invoke).toHaveBeenCalledWith(COUCH_TUNE, { number: 12 });
    });

    it('tells the main process whether the couch mode runs', async () => {
        invoke.mockResolvedValueOnce(undefined);

        await api.setCouchModeActive?.(true);

        expect(invoke).toHaveBeenCalledWith(COUCH_SET_ACTIVE, true);
    });

    it('asks the main process for voice typing', async () => {
        invoke.mockResolvedValueOnce(undefined);

        await api.startCouchDictation?.();

        expect(invoke).toHaveBeenCalledWith(COUCH_START_DICTATION);
    });

    it.each([
        ['Home', COUCH_HOME_PRESSED, 'onCouchHomePressed'],
        ['voice', COUCH_VOICE_PRESSED, 'onCouchVoicePressed'],
    ] as const)(
        'calls back on the %s key and stops when unsubscribed',
        (_name, channel, method) => {
            const callback = jest.fn();

            const unsubscribe = api[method]?.(callback);

            expect(on).toHaveBeenCalledWith(channel, expect.any(Function));
            const handler = on.mock.calls[0][1] as () => void;
            handler();
            expect(callback).toHaveBeenCalledTimes(1);

            unsubscribe?.();
            expect(off).toHaveBeenCalledWith(channel, handler);
        }
    );
});
