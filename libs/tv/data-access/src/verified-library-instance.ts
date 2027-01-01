import type { ServerInstanceInfo } from '@iptvnator/shared/interfaces';
import { LibraryError } from './library-error';

/** Validate the public library identity before sending protected requests. */
export function verifiedLibraryInstance(
    value: unknown,
    expectedInstance: string
) {
    const info = value as Partial<ServerInstanceInfo> | null;
    if (
        info?.service !== 'iptvnator' ||
        info.apiVersion !== 1 ||
        info.storage !== 'server' ||
        typeof info.instanceId !== 'string' ||
        !info.instanceId ||
        (info.auth !== 'none' && info.auth !== 'token')
    )
        throw new LibraryError(
            'This server does not offer a compatible shared library.'
        );
    if (expectedInstance && info.instanceId !== expectedInstance)
        throw new LibraryError(
            'The server library has changed. Connect again to confirm the new library.'
        );
    return info as ServerInstanceInfo & { instanceId: string };
}
