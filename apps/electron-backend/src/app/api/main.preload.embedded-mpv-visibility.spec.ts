import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';

const trackFrameVisibility = jest.fn();
const untrackFrameVisibility = jest.fn();

jest.mock('./embedded-mpv-frame-visibility', () => ({
    ...jest.requireActual('./embedded-mpv-frame-visibility'),
    trackFrameVisibility,
    untrackFrameVisibility,
}));

const invoke = jest.fn();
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
        on: jest.fn(),
        removeListener: jest.fn(),
    },
    webFrame: {
        getZoomLevel: jest.fn().mockReturnValue(0),
        setZoomLevel: jest.fn(),
    },
    webUtils: { getPathForFile: jest.fn() },
}));

describe('preload embedded MPV frame visibility', () => {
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

    it('tracks a created session under the native-view kill switch', async () => {
        const session = { id: 'synthetic-session' };
        invoke.mockResolvedValueOnce(session);

        await expect(
            api.createEmbeddedMpvSession?.({
                x: 0,
                y: 0,
                width: 320,
                height: 180,
            })
        ).resolves.toBe(session);

        expect(trackFrameVisibility).toHaveBeenCalledWith(
            'synthetic-session',
            'embedded-mpv:native-hidden-render-pause'
        );
    });

    it('tracks nothing when creating the session fails', async () => {
        const error = new Error('synthetic create failure');
        invoke.mockRejectedValueOnce(error);

        await expect(
            api.createEmbeddedMpvSession?.({
                x: 0,
                y: 0,
                width: 320,
                height: 180,
            })
        ).rejects.toBe(error);

        expect(trackFrameVisibility).not.toHaveBeenCalled();
    });

    it('stops tracking a session before disposing it', async () => {
        invoke.mockResolvedValueOnce(null);

        await api.disposeEmbeddedMpvSession?.('synthetic-session');

        expect(untrackFrameVisibility).toHaveBeenCalledWith(
            'synthetic-session'
        );
        expect(invoke).toHaveBeenCalledWith(
            'EMBEDDED_MPV_DISPOSE_SESSION',
            'synthetic-session'
        );
    });
});
