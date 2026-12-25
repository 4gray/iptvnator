import { readFileSync, writeFileSync, unlinkSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { safeStorage } from 'electron';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import {
    sameLibrary,
    type SourceServerConnection,
} from '@iptvnator/shared/interfaces';

import { getHostedServerAccessCode } from './hosted-server-session';

interface StoredConnection extends SourceServerConnection {
    name?: string;
    encryptedToken?: string;
    hosted?: boolean;
    disconnected?: true;
}
interface StoredProfile extends StoredConnection {
    others?: StoredConnection[];
}
const filename = () => join(getIptvnatorDataRoot(), 'source-server.json');

function validateStoredConnection(value: StoredConnection): void {
    if (
        typeof value?.apiUrl !== 'string' ||
        typeof value.instanceId !== 'string' ||
        (value.name !== undefined && typeof value.name !== 'string') ||
        !value.instanceId ||
        (value.disconnected !== undefined && value.disconnected !== true)
    )
        throw new Error('SOURCE_SYNC.INCOMPATIBLE');
    const url = new URL(value.apiUrl);
    if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
    )
        throw new Error('SOURCE_SYNC.INCOMPATIBLE');
}

function readStoredConnection(): StoredProfile | null {
    try {
        const value = JSON.parse(
            readFileSync(filename(), 'utf8')
        ) as StoredProfile;
        validateStoredConnection(value);
        if (value.others !== undefined) {
            if (!Array.isArray(value.others))
                throw new Error('SOURCE_SYNC.INCOMPATIBLE');
            for (const item of value.others) {
                validateStoredConnection(item);
                if (!item.disconnected)
                    throw new Error('SOURCE_SYNC.INCOMPATIBLE');
            }
        }
        return value;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new Error('SOURCE_SYNC.INCOMPATIBLE', { cause: error });
    }
}

export function readSourceServerConfig(): StoredConnection | null {
    const config = readStoredConnection();
    return config?.disconnected ? null : config;
}

export function readSavedSourceServerConfig(): StoredConnection | null {
    try {
        const config = readStoredConnection();
        return config?.disconnected ? config : null;
    } catch {
        return null;
    }
}

// Legacy files are a one-item list. The first record remains the active
// (or most recently disconnected) profile understood by older releases.
export function storedLibraries(): StoredConnection[] {
    const profile = readStoredConnection();
    if (!profile) return [];
    const { others = [], ...first } = profile;
    return [first, ...others];
}

export function removeLibrary(connection: SourceServerConnection): void {
    const [first, ...others] = storedLibraries().filter(
        (item) => !sameLibrary(item, connection)
    );
    if (!first) return clearSourceServerConfig();
    const active = sameLibrary(readSourceServerConfig(), connection);
    writeStoredConnection({
        ...first,
        others,
        ...(active ? { disconnected: true } : {}),
    });
    sessionTokens.delete(tokenId(connection));
    if (active) delete process.env.IPTVNATOR_SOURCE_PROFILE;
}

export function activateSourceServerProfile(): void {
    try {
        const config = readSourceServerConfig();
        if (!config) {
            delete process.env.IPTVNATOR_SOURCE_PROFILE;
            return;
        }
        process.env.IPTVNATOR_SOURCE_PROFILE = createHash('sha256')
            .update(config.instanceId)
            .digest('hex');
    } catch {
        // Keep both the standalone database and previous server projections closed.
        // The renderer opens recovery settings against this disposable profile.
        process.env.IPTVNATOR_SOURCE_PROFILE = createHash('sha256')
            .update('iptvnator:source-config-recovery')
            .digest('hex');
    }
}

// Token-only saves can leave the on-disk record unchanged.
let libraryRevision = 0;
export const sourceLibraryRevision = () => libraryRevision;

const sessionTokens = new Map<string, string>();
const tokenId = ({ apiUrl, instanceId }: SourceServerConnection) =>
    JSON.stringify([apiUrl, instanceId]);

export function hasSessionToken(config: SourceServerConnection) {
    return sessionTokens.has(tokenId(config));
}

export function sourceServerToken(config: StoredConnection): string {
    const sessionToken = sessionTokens.get(tokenId(config));
    if (sessionToken !== undefined) return sessionToken;
    const hostedCode = getHostedServerAccessCode(config);
    if (hostedCode) return hostedCode;
    if (!config.encryptedToken) return '';
    try {
        return safeStorage.decryptString(
            Buffer.from(config.encryptedToken, 'base64')
        );
    } catch {
        throw new Error('SOURCE_SYNC.LOCKED');
    }
}

export function saveSourceServerConfig(
    config: SourceServerConnection & { hosted?: boolean; name?: string },
    token: string,
    previous?: SourceServerConnection,
    activate = true
): boolean {
    // Linux basic_text does not provide OS-protected encryption.
    const protectedStorage =
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' ||
            safeStorage.getSelectedStorageBackend() !== 'basic_text');
    const encryptedToken =
        token && protectedStorage
            ? safeStorage.encryptString(token).toString('base64')
            : undefined;
    let entries: StoredConnection[] = [];
    try {
        entries = storedLibraries();
    } catch {
        // Explicit connection from the existing recovery screen replaces a corrupt file.
        if (!activate || previous) throw new Error('SOURCE_SYNC.INCOMPATIBLE');
    }
    const existing = entries.find((entry) => sameLibrary(entry, config));
    const others = entries.filter(
        (entry) =>
            entry.apiUrl !== config.apiUrl && !sameLibrary(entry, previous)
    );
    const updated = {
        ...config,
        name: config.name?.trim() ?? existing?.name,
        encryptedToken,
    };
    if (activate) {
        writeStoredConnection({
            ...updated,
            others: others.map((item) => ({ ...item, disconnected: true })),
        });
    } else {
        const [first, ...rest] = others;
        const saved = { ...updated, disconnected: true as const };
        writeStoredConnection(
            first ? { ...first, others: [...rest, saved] } : saved
        );
    }
    if (previous) sessionTokens.delete(tokenId(previous));
    if (existing) sessionTokens.delete(tokenId(existing));
    if (token && !protectedStorage) sessionTokens.set(tokenId(config), token);
    return !token || protectedStorage;
}

function writeStoredConnection(config: StoredProfile): void {
    const temporary = `${filename()}.${randomUUID()}.tmp`;
    try {
        writeFileSync(temporary, JSON.stringify(config), {
            mode: 0o600,
            flag: 'wx',
            flush: true,
        });
        renameSync(temporary, filename());
        libraryRevision++;
    } finally {
        try {
            unlinkSync(temporary);
        } catch {
            /* Renamed or never created. */
        }
    }
}

export function disconnectSourceServerConfig(): void {
    let config: StoredConnection | null;
    try {
        config = readStoredConnection();
    } catch {
        // A corrupt record can still be cleared to leave the recovery profile.
        clearSourceServerConfig();
        return;
    }
    if (config && !config.disconnected)
        writeStoredConnection({ ...config, disconnected: true });
    if (config) sessionTokens.delete(tokenId(config));
    delete process.env.IPTVNATOR_SOURCE_PROFILE;
}

export function clearSourceServerConfig(): void {
    try {
        unlinkSync(filename());
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
            throw new Error('SOURCE_SYNC.REQUEST_FAILED', { cause: error });
    }
    libraryRevision++;
    sessionTokens.clear();
    delete process.env.IPTVNATOR_SOURCE_PROFILE;
}
