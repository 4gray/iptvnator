import { mockFn } from './mock-fn';

export class ElectronServiceStub {
    ipcRenderer = {
        send: mockFn(),
        on: mockFn(),
        removeAllListeners: mockFn(),
    };
    remote = {
        process: {
            platform: 'linux',
            argv: [0, 1],
        },
        app: {
            getVersion: mockFn(() => '1.0.0'),
        },
    };

    isElectron = true;

    removeAllListeners(_type: string): void {
        void _type;
        return undefined;
    }

    getAppVersion() {
        return this.remote.app.getVersion();
    }

    sendIpcEvent<T = unknown>(_type: string, _payload?: unknown): T {
        void _type;
        void _payload;
        return undefined as T;
    }

    listenOn(_command: string, _callback: (...args: unknown[]) => void): void {
        void _command;
        void _callback;
        return undefined;
    }

    getAppEnvironment() {
        return 'electron';
    }
}
