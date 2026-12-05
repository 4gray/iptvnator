export const BACKEND_UNREACHABLE_TIMEOUT_MS = 15_000;

export const backendUnavailableMessage = (server: string) =>
    `Can't reach the IPTVnator server at ${server}`;

interface BackendUnavailableInput {
    enabled: boolean;
    connecting: boolean;
    backendConnected: boolean;
    providerReady: boolean;
    server: string;
}

/** Times an uninterrupted initial connection without cancelling its underlying retry. */
export class BackendUnavailableMonitor {
    private timer?: ReturnType<typeof setTimeout>;
    private enabled = false;
    private connecting = false;
    private backendConnected = false;
    private providerReady = false;
    private server = '';
    private unreachableServer = '';

    constructor(
        private readonly actions: { publish: () => void; retry: () => void }
    ) {}

    get error() {
        return this.unreachableServer
            ? backendUnavailableMessage(this.unreachableServer)
            : '';
    }

    update(input: BackendUnavailableInput) {
        this.enabled = input.enabled;
        this.connecting = input.connecting;
        this.backendConnected = input.backendConnected;
        this.providerReady = input.providerReady;
        this.server = input.server;
        if (this.healthy() || !this.enabled || !this.server) {
            this.cancelTimer();
            this.setUnreachableServer('');
            return;
        }
        if (!this.connecting) {
            this.cancelTimer();
            return;
        }
        if (this.unreachableServer && this.unreachableServer !== input.server)
            this.setUnreachableServer('');
        if (!this.unreachableServer) this.startTimer();
    }

    tryAgain() {
        if (!this.unreachableServer) return;
        this.setUnreachableServer('');
        this.actions.retry();
        if (this.active()) this.startTimer();
    }

    dispose() {
        this.cancelTimer();
    }

    private healthy() {
        return this.backendConnected || this.providerReady;
    }

    private active() {
        return (
            this.enabled &&
            this.connecting &&
            !this.healthy() &&
            this.server.length > 0
        );
    }

    private startTimer() {
        this.cancelTimer();
        this.timer = setTimeout(() => {
            this.timer = undefined;
            if (this.active()) this.setUnreachableServer(this.server);
        }, BACKEND_UNREACHABLE_TIMEOUT_MS);
    }

    private cancelTimer() {
        if (this.timer === undefined) return;
        clearTimeout(this.timer);
        this.timer = undefined;
    }

    private setUnreachableServer(server: string) {
        if (this.unreachableServer === server) return;
        this.unreachableServer = server;
        this.actions.publish();
    }
}
