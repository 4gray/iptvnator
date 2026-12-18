import {
    createElectronBridgeInvokers,
    ELECTRON_BRIDGE_INVOKE_CHANNELS,
} from './electron-bridge-invoke-channels';
import { APP_UPDATE_GET_RELEASE_NOTES, WINDOW_MINIMIZE } from './ipc-commands';

describe('ELECTRON_BRIDGE_INVOKE_CHANNELS', () => {
    it('gives every forwarded method its own channel', () => {
        const channels = Object.values(ELECTRON_BRIDGE_INVOKE_CHANNELS);

        expect(new Set(channels).size).toBe(channels.length);
        expect(channels.every((channel) => channel.length > 0)).toBe(true);
    });
});

describe('createElectronBridgeInvokers', () => {
    it('builds one forwarder per mapped method', () => {
        const api = createElectronBridgeInvokers(jest.fn());

        expect(Object.keys(api).sort()).toEqual(
            Object.keys(ELECTRON_BRIDGE_INVOKE_CHANNELS).sort()
        );
    });

    it('forwards the arguments unchanged and returns the invoke result', async () => {
        const invoke = jest.fn().mockResolvedValue({ status: 'idle' });
        const api = createElectronBridgeInvokers(invoke);
        const request = { direction: 'previous' as const };

        await expect(api.getAppUpdateReleaseNotes(request)).resolves.toEqual({
            status: 'idle',
        });
        await api.minimizeWindow();

        expect(invoke).toHaveBeenNthCalledWith(
            1,
            APP_UPDATE_GET_RELEASE_NOTES,
            request
        );
        expect(invoke).toHaveBeenNthCalledWith(2, WINDOW_MINIMIZE);
    });
});
