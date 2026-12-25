import { app, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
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

export function registerHostedCloudflareSetup(
    checkSender: (event: IpcMainInvokeEvent) => void,
    stopped: () => boolean,
    connect: (
        configuration: HostedServerMode,
        token: string
    ) => Promise<HostedServerStatus>
): void {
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
                    certificatePath:
                        'certificatePath' in command &&
                        typeof command.certificatePath === 'string' &&
                        command.certificatePath.length <= 4096
                            ? command.certificatePath
                            : undefined,
                    keyPath:
                        'keyPath' in command &&
                        typeof command.keyPath === 'string' &&
                        command.keyPath.length <= 4096
                            ? command.keyPath
                            : undefined,
                });
            throw new Error('Invalid Cloudflare setup command');
        }
    );
    app?.once?.('will-quit', (event) => {
        if (!broker.hasActiveSetup) return;
        event.preventDefault();
        void broker.cancel().finally(() => app.quit());
    });
}
