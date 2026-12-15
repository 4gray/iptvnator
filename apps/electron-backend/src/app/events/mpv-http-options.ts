import { joinMpvHeaderFields } from '../util/mpv-string-list.util';
import {
    MPV_IPC_COMMAND_TIMEOUT_MS,
    sendMpvCommand,
    type MpvIpcCommandOptions,
} from './mpv-ipc-command';

const httpOptionNames = [
    'user-agent',
    'referrer',
    'http-header-fields',
] as const;
type HttpOptionName = (typeof httpOptionNames)[number];

export type MpvHttpOptions = Partial<Record<HttpOptionName, string>>;

export function mpvHttpOptions(options: {
    effectiveUserAgent?: string;
    effectiveReferer?: string;
    headerFields: readonly string[];
}): MpvHttpOptions {
    const { effectiveUserAgent, effectiveReferer, headerFields } = options;
    return {
        ...(effectiveUserAgent ? { 'user-agent': effectiveUserAgent } : {}),
        ...(effectiveReferer ? { referrer: effectiveReferer } : {}),
        ...(headerFields.length
            ? { 'http-header-fields': joinMpvHeaderFields(headerFields) }
            : {}),
    };
}

/** HTTP options are global for the duration of a tune, including nested playlists. */
export class MpvHttpOverrides {
    private readonly active = new Map<
        HttpOptionName,
        { original: string | string[]; value: string }
    >();

    needsUpdate(options: MpvHttpOptions): boolean {
        return httpOptionNames.some(
            (name) => this.active.get(name)?.value !== options[name]
        );
    }

    async apply(
        socketPath: string,
        options: MpvHttpOptions,
        shouldDispatch: () => boolean,
        onStopDispatched?: () => void
    ): Promise<boolean> {
        const changes = httpOptionNames.filter(
            (name) => this.active.get(name)?.value !== options[name]
        );
        if (!changes.length) return shouldDispatch();

        // Finish the old input before changing credentials. MPV can continue
        // opening playlist children until it has fully stopped.
        if (
            onStopDispatched &&
            !(await stopMpvInput(socketPath, shouldDispatch, onStopDispatched))
        ) {
            return false;
        }
        for (const name of changes) {
            const property = `options/${name}`;
            const saved = this.active.get(name);
            const original =
                saved?.original ??
                (await readHttpOption(socketPath, property, {
                    shouldDispatch,
                }));
            if (original === undefined) return false;
            const value = options[name];
            if (
                !(await sendMpvCommand(
                    socketPath,
                    'set_property',
                    [property, value ?? original],
                    { shouldDispatch }
                ))
            ) {
                return false;
            }
            if (value === undefined) this.active.delete(name);
            else this.active.set(name, { original, value });
        }
        return true;
    }
}

async function readHttpOption(
    socketPath: string,
    property: string,
    commandOptions: MpvIpcCommandOptions
): Promise<string | string[] | undefined> {
    const reply = await sendMpvCommand(
        socketPath,
        'get_property',
        [property],
        commandOptions
    );
    if (!reply) return undefined;
    if (typeof reply.data === 'string') return reply.data;
    if (
        Array.isArray(reply.data) &&
        reply.data.every((field) => typeof field === 'string')
    ) {
        return reply.data;
    }
    throw new Error('MPV returned an invalid HTTP option');
}

async function stopMpvInput(
    socketPath: string,
    shouldDispatch: () => boolean,
    onDispatched: () => void
): Promise<boolean> {
    if (
        !(await sendMpvCommand(socketPath, 'stop', [], {
            shouldDispatch,
            onDispatched,
        }))
    ) {
        return false;
    }
    const deadline = Date.now() + MPV_IPC_COMMAND_TIMEOUT_MS;
    while (shouldDispatch()) {
        const reply = await sendMpvCommand(
            socketPath,
            'get_property',
            ['idle-active'],
            { shouldDispatch }
        );
        if (!reply) return false;
        if (reply.data === true) return true;
        if (Date.now() >= deadline)
            throw new Error('MPV did not stop the previous input');
        await new Promise<void>((resolve) => setTimeout(resolve, 50).unref());
    }
    return false;
}
