import type { ServerInstanceInfo } from './server-storage.contract';
import {
    SOURCE_SYNC_CAPABILITY,
    type SourceInventory,
    type SourceLibraryChange,
    type SourceServerConnection,
    type SourceServerResponse,
} from './source-sync.interface';

export const sameLibrary = (
    a: SourceServerConnection | null | undefined,
    b: SourceServerConnection | null | undefined
) => !!a && a.apiUrl === b?.apiUrl && a.instanceId === b.instanceId;

export function libraryTarget<T extends SourceServerConnection>(
    servers: T[],
    change: SourceLibraryChange
): T | undefined {
    if (
        change.name !== undefined &&
        (typeof change.name !== 'string' || change.name.length > 120)
    )
        throw new Error('SOURCE_SYNC.REQUEST_FAILED');
    const previous = servers.find((server) =>
        sameLibrary(server, change.previous)
    );
    const requiresSaved =
        change.action === 'inspect' || change.action === 'remove';
    if (
        (!previous && (change.previous || requiresSaved)) ||
        (requiresSaved && previous?.apiUrl !== change.apiUrl)
    )
        throw new Error('SOURCE_SYNC.SAVED_INSTANCE_CHANGED');
    if (
        servers.some(
            (server) => server !== previous && server.apiUrl === change.apiUrl
        )
    )
        throw new Error('SOURCE_SYNC.DUPLICATE');
    return previous;
}

function requireSuccess(status: number): void {
    if (status === 401 || status === 403) throw new Error('SOURCE_SYNC.LOCKED');
    if (status === 409) throw new Error('SOURCE_SYNC.SAVED_INSTANCE_CHANGED');
    if (status !== 200) throw new Error('SOURCE_SYNC.CONNECTION_FAILED');
}

/** No saved credential leaves this device until the endpoint proves its identity. */
export async function verifyLibrary(
    change: SourceLibraryChange,
    readToken: () => string,
    request: (
        connection?: SourceServerConnection,
        token?: string
    ) => Promise<SourceServerResponse>
) {
    const { apiUrl, previous } = change;
    if (
        change.token &&
        (typeof change.token !== 'string' || change.token.length > 8192)
    )
        throw new Error('SOURCE_SYNC.LOCKED');
    const probe = await request();
    requireSuccess(probe.status);
    assertSourceInstance(probe.body);
    const connection = { apiUrl, instanceId: probe.body.instanceId };
    const unchanged = sameLibrary(connection, previous);
    if (
        previous?.apiUrl === apiUrl &&
        !unchanged &&
        !(change.action === 'save' && change.token)
    )
        throw new Error('SOURCE_SYNC.SAVED_INSTANCE_CHANGED');
    const token = change.token || (unchanged ? readToken() : '');
    const inventory = await request(connection, token);
    requireSuccess(inventory.status);
    const entries = (inventory.body as SourceInventory)?.entries;
    if (
        !Array.isArray(entries) ||
        entries.some(
            (entry) =>
                typeof entry?.revision !== 'string' ||
                !entry.revision.trim() ||
                typeof entry.source?.id !== 'string' ||
                !entry.source.id.trim() ||
                typeof entry.source.title !== 'string' ||
                !entry.source.title.trim() ||
                !['m3u-url', 'm3u-text', 'stalker', 'xtream'].includes(
                    entry.source.kind
                )
        )
    )
        throw new Error('SOURCE_SYNC.INCOMPATIBLE');
    return { connection, token, count: entries.length };
}

export function assertSourceInstance(
    value: unknown
): asserts value is ServerInstanceInfo & { instanceId: string } {
    const info = value as ServerInstanceInfo;
    if (
        info?.service !== 'iptvnator' ||
        info.apiVersion !== 1 ||
        info.storage !== 'server' ||
        typeof info.instanceId !== 'string' ||
        !info.instanceId ||
        !Array.isArray(info.capabilities) ||
        !info.capabilities.includes(SOURCE_SYNC_CAPABILITY)
    )
        throw new Error('SOURCE_SYNC.INCOMPATIBLE');
}
