import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import type {
    HostedServerMode,
    HostedServerStatus,
} from '@iptvnator/shared/interfaces';
import { handleBridgeInvoke } from '../events/bridge-invoke-handler';
import {
    createCloudflareSetupCli,
    resolveCloudflareCliBundle,
} from './cloudflare-setup-cli';
import { HostedCloudflareSetupBroker } from './hosted-cloudflare-setup-broker';
import { createCloudflareSetupDiagnosticStore } from './cloudflare-setup-diagnostic';
import { hostedDataDir } from './hosted-server-files';

let registeredBroker: HostedCloudflareSetupBroker | undefined;

/** Both will-quit and the source profile restart must await CLI cleanup. */
export function stopHostedCloudflareSetup(): Promise<void> | undefined {
    if (!registeredBroker?.hasActiveSetup) return;
    return registeredBroker.cancel().then(() => undefined);
}

function boundedPath(
    command: object,
    field: 'certificatePath' | 'keyPath'
): string | undefined {
    if (!(field in command)) return undefined;
    const value = (command as Record<string, unknown>)[field];
    return typeof value === 'string' && value.length <= 4096
        ? value
        : undefined;
}
export function registerHostedCloudflareSetup(
    checkSender: (event: IpcMainInvokeEvent) => void,
    stopped: () => boolean,
    connect: (
        configuration: HostedServerMode,
        token: string
    ) => Promise<HostedServerStatus>
): {
    isResetting: () => boolean;
    reset: (
        operation: () => Promise<HostedServerStatus>
    ) => Promise<HostedServerStatus>;
} {
    let resetting = false;
    const bundle = () => resolveCloudflareCliBundle(process.resourcesPath);
    const diagnostics = createCloudflareSetupDiagnosticStore(hostedDataDir());
    const broker = new HostedCloudflareSetupBroker(
        () => !!bundle(),
        () => {
            const pinned = bundle();
            if (!pinned) throw new Error('Cloudflare setup bundle unavailable');
            return createCloudflareSetupCli(
                pinned,
                join(hostedDataDir(), 'cloudflare-authorization'),
                (url) => shell.openExternal(url)
            );
        },
        connect,
        () => ({
            certificatePath: join(
                hostedDataDir(),
                'tunnel-origin-tls',
                'origin-cert.pem'
            ),
            keyPath: join(
                hostedDataDir(),
                'tunnel-origin-tls',
                'origin-key.pem'
            ),
        }),
        diagnostics.write,
        diagnostics.read()
    );
    registeredBroker = broker;
    handleBridgeInvoke(
        ipcMain,
        'hostedCloudflareSetupControl',
        (event, command: unknown) => {
            checkSender(event);
            if (
                !command ||
                typeof command !== 'object' ||
                !('action' in command)
            )
                throw new Error('Invalid Cloudflare setup command');
            const action = command.action;
            if (resetting) return { stage: 'busy' } as const;
            if (action === 'status' || action === 'cancel')
                return broker.command({ action });
            if (!stopped()) return broker.blockedHost();
            if (action === 'begin') return broker.command({ action });
            if (
                (action === 'account' || action === 'tunnel') &&
                'id' in command &&
                typeof command.id === 'string' &&
                command.id.length <= 36
            )
                return broker.command({ action, id: command.id });
            if (
                action === 'connect' &&
                'origin' in command &&
                typeof command.origin === 'string' &&
                command.origin.length <= 512
            )
                return broker.command({
                    action,
                    origin: command.origin,
                    certificatePath: boundedPath(command, 'certificatePath'),
                    keyPath: boundedPath(command, 'keyPath'),
                });
            throw new Error('Invalid Cloudflare setup command');
        }
    );
    return {
        isResetting: () => resetting,
        async reset(operation) {
            if (resetting)
                throw new Error('Hosted setup reset already running');
            resetting = true;
            try {
                // Drain before entering the serialized hosted lifecycle queue:
                // a confirmed local-start may itself be waiting on that queue.
                if (broker.hasActiveSetup) {
                    const result = await broker.cancel();
                    if (
                        result.stage === 'error' &&
                        result.issue?.startsWith('session-')
                    )
                        throw new Error(
                            'Could not close temporary Cloudflare authorization safely'
                        );
                }
                return await operation();
            } finally {
                resetting = false;
            }
        },
    };
}
