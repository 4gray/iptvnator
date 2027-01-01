import {
    ipcMain,
    type IpcMainInvokeEvent,
    type UtilityProcess,
} from 'electron';
import type {
    HostedServerMode,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import { handleBridgeInvoke } from '../events/bridge-invoke-handler';
import { legacyHostedControl } from './hosted-legacy-control';
import {
    validateHostedMode,
    validateHostedTunnelToken,
} from './hosted-mode-config';
import { resetHostedConnectionFiles } from './hosted-server-files';
import { forgetHostedCloudflareCredential } from './hosted-cloudflare.service';
import { getHostedServerAccessCode } from './hosted-server-session';
import {
    HOSTED_SERVER_ENABLED,
    HOSTED_SERVER_MODE,
    HOSTED_SERVER_CONFIGURATIONS,
    HOSTED_SERVER_LAN_ADDRESS,
    store,
} from './store.service';

interface HostedLifecycle {
    state(): HostedServerStatus;
    setState(state: HostedServerStatus): void;
    worker(): UtilityProcess | undefined;
    status(): HostedServerStatus;
    verifyPublicRoute(): Promise<void> | undefined;
    availableAddresses(): string[];
    savedAddress(): string;
    stop(): Promise<void>;
    start(
        address: string,
        configuration?: HostedServerMode,
        token?: string
    ): Promise<void>;
    run(operation: () => Promise<void>): Promise<HostedServerStatus>;
    resetSetup(
        operation: () => Promise<HostedServerStatus>
    ): Promise<HostedServerStatus>;
    isResetting(): boolean;
}

export function registerHostedServerControl(
    checkSender: (event: IpcMainInvokeEvent) => void,
    lifecycle: HostedLifecycle
) {
    handleBridgeInvoke(
        ipcMain,
        'hostedServerControl',
        (event, command: unknown) => {
            checkSender(event);
            if (command === 'status') {
                lifecycle.verifyPublicRoute();
                return lifecycle.status();
            }
            if (command === 'test-remote') {
                if (
                    lifecycle.state().state !== 'running' ||
                    lifecycle.state().mode !== 'cloudflare' ||
                    !lifecycle.state().endpoint
                )
                    throw new Error('Remote route is unavailable');
                return Promise.resolve(lifecycle.verifyPublicRoute()).then(
                    lifecycle.status
                );
            }
            if (command === 'reset-setup')
                return lifecycle.resetSetup(() =>
                    lifecycle.run(async () => {
                        store.set(HOSTED_SERVER_ENABLED, false);
                        await lifecycle.stop();
                        if (lifecycle.worker())
                            throw new Error('Hosted worker still running');
                        resetHostedConnectionFiles(() => {
                            forgetHostedCloudflareCredential();
                            store.delete(HOSTED_SERVER_MODE);
                            store.delete(HOSTED_SERVER_CONFIGURATIONS);
                            store.delete(HOSTED_SERVER_LAN_ADDRESS);
                        });
                    })
                );
            if (lifecycle.isResetting())
                throw new Error('Hosted setup reset in progress');
            if (command === 'stop')
                return lifecycle.run(async () => {
                    store.set(HOSTED_SERVER_ENABLED, false);
                    await lifecycle.stop();
                });
            if (
                command &&
                typeof command === 'object' &&
                'start' in command &&
                command.start === true
            ) {
                if ('configuration' in command) {
                    const mode = validateHostedMode(
                        command.configuration,
                        lifecycle.availableAddresses()
                    );
                    const token = validateHostedTunnelToken(command, mode);
                    return lifecycle.run(async () => {
                        await lifecycle.stop();
                        await lifecycle.start(
                            mode.mode === 'lan' ? mode.address : '',
                            mode,
                            token
                        );
                    });
                }
                const address =
                    'lanAddress' in command ? command.lanAddress : '';
                if (
                    typeof address !== 'string' ||
                    (address &&
                        !lifecycle.availableAddresses().includes(address))
                )
                    throw new Error('Invalid hosted server address');
                return lifecycle.run(() => lifecycle.start(address));
            }
            const result = legacyHostedControl(command, lifecycle);
            if (result) return result;
            throw new Error('Invalid hosted server command');
        }
    );
    handleBridgeInvoke(ipcMain, 'hostedServerAccessCode', (event) => {
        checkSender(event);
        if (lifecycle.state().state !== 'running' || lifecycle.state().mode)
            throw new Error('Server access code is unavailable');
        return getHostedServerAccessCode();
    });
}
