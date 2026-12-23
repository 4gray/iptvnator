import {
    readFileSync,
    writeFileSync,
    renameSync,
    unlinkSync,
    statSync,
} from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { safeStorage } from 'electron';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import type {
    ProxyConfig,
    ProxyMode,
    RequestProxyMode,
    ResolvedProxy,
} from '@iptvnator/shared/interfaces';

/**
 * Device-local proxy store (issue #153).
 *
 * The configuration lives in its own file under the data root, not in the
 * synced `Settings`. That is deliberate: it keeps the proxy — and in
 * particular the proxy password — out of sync, backups and exports. The
 * password is encrypted at rest with Electron `safeStorage`; the rest of the
 * record is plain so a user can still read what host they pointed at.
 */

const PROXY_MODES: readonly ProxyMode[] = ['off', 'system', 'manual'];

/**
 * Schemes accepted for a manual proxy. `socks` and `socks5` are normalised to
 * `socks5h` on read so the proxy resolves hostnames remotely (issue #153,
 * point 2); both are accepted here because that is what a user pastes.
 */
const ALLOWED_PROXY_PROTOCOLS = new Set([
    'http:',
    'https:',
    'socks:',
    'socks5:',
    'socks5h:',
]);

interface StoredProxyConfig {
    mode: ProxyMode;
    url?: string;
    username?: string;
    /** Base64 of the `safeStorage`-encrypted password. */
    encryptedPassword?: string;
    bypass?: string[];
    scope?: 'global';
}

const filename = (): string => join(getIptvnatorDataRoot(), 'proxy.json');

/**
 * Parsed-config cache keyed on the file's modification time. The resolver reads
 * this on every outbound request, so re-parsing each time is wasteful; an
 * external edit (or this module's own write) changes the mtime and invalidates
 * it. `miss` records a read that found no file so a proxy-less install does not
 * stat-and-miss on every request.
 */
let cache:
    | {
          file: string;
          mtimeMs: number;
          value: StoredProxyConfig | null;
          error: string | null;
      }
    | { miss: true }
    | undefined;

/** Throws on anything that is not a manual proxy URL we will actually use. */
function parseProxyUrl(raw: string): URL {
    const url = new URL(raw);
    if (!ALLOWED_PROXY_PROTOCOLS.has(url.protocol)) {
        throw new Error('PROXY.INVALID_SCHEME');
    }
    // A proxy URL carries no path/query/fragment. http(s) parse to a '/'
    // pathname; the socks schemes are non-special and parse to an empty one.
    if (
        !url.hostname ||
        (url.pathname !== '/' && url.pathname !== '') ||
        url.search ||
        url.hash
    ) {
        throw new Error('PROXY.INVALID_URL');
    }
    // Credentials belong in username/password, never in the URL, so the
    // password can be encrypted and kept out of a SOCKS/HTTP CONNECT line.
    if (url.username || url.password) {
        throw new Error('PROXY.CREDENTIALS_IN_URL');
    }
    return url;
}

function parseStored(raw: string): StoredProxyConfig {
    const value = JSON.parse(raw) as StoredProxyConfig;
    if (!PROXY_MODES.includes(value?.mode)) {
        throw new Error('PROXY.INCOMPATIBLE');
    }
    if (value.mode === 'manual') {
        if (typeof value.url !== 'string') {
            throw new Error('PROXY.INCOMPATIBLE');
        }
        parseProxyUrl(value.url);
        const { bypass } = value;
        if (
            bypass !== undefined &&
            !(
                Array.isArray(bypass) &&
                bypass.every((entry) => typeof entry === 'string')
            )
        ) {
            throw new Error('PROXY.INCOMPATIBLE');
        }
    }
    return value;
}

/**
 * Read and cache the stored configuration, recording any parse failure instead
 * of throwing it. A corrupt `proxy.json` must neither brick startup nor block
 * the save that would repair it (issue #153): callers that resolve a proxy see
 * `null` while {@link readProxyMode} reports `blocked`, so nothing connects
 * around the chosen proxy, and the Proxy section surfaces `error` so the user
 * can see it and save over the file.
 */
function readStoredEntry(): {
    value: StoredProxyConfig | null;
    error: string | null;
} {
    const file = filename();
    let mtimeMs: number;
    try {
        mtimeMs = statSync(file).mtimeMs;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            cache = { miss: true };
            return { value: null, error: null };
        }
        // A file that exists but cannot be stat'd is reported, not cached:
        // the next read re-stats it.
        cache = undefined;
        return { value: null, error: 'PROXY.INCOMPATIBLE' };
    }

    if (
        cache &&
        'mtimeMs' in cache &&
        cache.file === file &&
        cache.mtimeMs === mtimeMs
    ) {
        return { value: cache.value, error: cache.error };
    }

    try {
        const value = parseStored(readFileSync(file, 'utf8'));
        cache = { file, mtimeMs, value, error: null };
        return { value, error: null };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            cache = { miss: true };
            return { value: null, error: null };
        }
        // Cache the corrupt read keyed on mtime so the resolver does not
        // re-parse a broken file on every outbound request; an external edit
        // or a save changes the mtime and triggers a fresh read.
        cache = { file, mtimeMs, value: null, error: 'PROXY.INCOMPATIBLE' };
        return { value: null, error: 'PROXY.INCOMPATIBLE' };
    }
}

function readStored(): StoredProxyConfig | null {
    return readStoredEntry().value;
}

/**
 * The reason the stored proxy file could not be read, or `null` when it is
 * absent or valid. The renderer shows this in the Proxy section so a corrupt
 * `proxy.json` is visible and can be saved over (issue #153).
 */
export function readProxyConfigError(): string | null {
    return readStoredEntry().error;
}

function decryptPassword(stored: StoredProxyConfig): string | undefined {
    if (!stored.encryptedPassword) return undefined;
    if (!safeStorage.isEncryptionAvailable()) return undefined;
    try {
        return safeStorage.decryptString(
            Buffer.from(stored.encryptedPassword, 'base64')
        );
    } catch {
        // A password written on another machine or OS keychain cannot be read
        // here. Treat it as unset rather than failing the whole request layer.
        return undefined;
    }
}

/** Normalise `socks`/`socks5` to `socks5h` for remote DNS; leave others as is. */
function toRemoteDnsUrl(url: URL): string {
    if (url.protocol === 'socks:' || url.protocol === 'socks5:') {
        const copy = new URL(url.href);
        copy.protocol = 'socks5h:';
        return copy.href;
    }
    return url.href;
}

/**
 * The stored configuration with the password omitted. This is the shape the
 * renderer may read: it never receives the password back, only whether one is
 * set (see {@link proxyPasswordIsSet}).
 */
export function readProxyConfig(): ProxyConfig | null {
    const stored = readStored();
    if (!stored) return null;
    return {
        mode: stored.mode,
        url: stored.url,
        username: stored.username,
        bypass: stored.bypass,
        scope: stored.scope,
    };
}

/** Whether a manual-mode password is stored, without revealing it. */
export function proxyPasswordIsSet(): boolean {
    return Boolean(readStored()?.encryptedPassword);
}

/**
 * The stored proxy mode, for callers that must tell `off` from `system` without
 * resolving a manual proxy (the request layer forces direct in `off`, issue
 * #153, point 6). Defaults to `system` when nothing is stored, so existing
 * installs keep following the OS/environment proxy. A file that exists but
 * cannot be read is `blocked`: the user may have chosen a manual proxy, so
 * falling back to `system` could silently connect directly.
 */
export function readProxyMode(): RequestProxyMode {
    const { value, error } = readStoredEntry();
    if (error) return 'blocked';
    return value?.mode ?? 'system';
}

/**
 * The proxy as the request layer and workers need it, or `null` when no manual
 * proxy applies. Only `manual` mode resolves here: `off` means direct and
 * `system` is handled by Electron's session and the environment, both outside
 * this store.
 */
export function readResolvedProxy(): ResolvedProxy | null {
    const stored = readStored();
    if (!stored || stored.mode !== 'manual' || !stored.url) return null;
    const url = parseProxyUrl(stored.url);
    return {
        url: toRemoteDnsUrl(url),
        username: stored.username || undefined,
        password: decryptPassword(stored),
        bypass: stored.bypass ?? [],
    };
}

/**
 * Resolve a configuration object (not necessarily the stored one) to what the
 * request layer needs, for the settings "test" button. A password the caller
 * left out is taken from the stored record when it is for the same proxy URL,
 * so the user can test an edited form without retyping the saved password.
 */
export function resolveProxyConfig(config: ProxyConfig): ResolvedProxy | null {
    if (config.mode !== 'manual' || !config.url) return null;
    const url = parseProxyUrl(config.url);
    let password = config.password;
    if (password === undefined) {
        const stored = readStored();
        password =
            stored && stored.url === config.url
                ? decryptPassword(stored)
                : undefined;
    }
    return {
        url: toRemoteDnsUrl(url),
        username: config.username || undefined,
        password: password || undefined,
        bypass: config.bypass ?? [],
    };
}

/**
 * Persist the proxy configuration atomically.
 *
 * A password is handled by presence: a string (including empty) replaces the
 * stored password, and `undefined` keeps whatever is already stored, so the
 * renderer can save other fields without ever reading the password back first.
 * `safeStorage` must be available to set a password; if it is not, the save
 * fails rather than writing the password in cleartext.
 */
export function writeProxyConfig(config: ProxyConfig): void {
    if (!PROXY_MODES.includes(config.mode)) {
        throw new Error('PROXY.INVALID_MODE');
    }

    const previous = readStored();
    const next: StoredProxyConfig = { mode: config.mode };

    if (config.mode === 'manual') {
        if (typeof config.url !== 'string') {
            throw new Error('PROXY.URL_REQUIRED');
        }
        parseProxyUrl(config.url);
        next.url = config.url;
        if (config.username) next.username = config.username;
        if (config.bypass?.length) next.bypass = config.bypass;
        next.scope = config.scope ?? 'global';

        if (config.password === undefined) {
            // Carry the stored password forward only while the proxy URL is
            // unchanged. Changing the URL with a blank password drops the saved
            // password so it is never replayed to a new host (issue #153,
            // point 5): the user re-enters it for the new proxy.
            if (previous?.encryptedPassword && previous.url === config.url) {
                next.encryptedPassword = previous.encryptedPassword;
            }
        } else if (config.password !== '') {
            if (!safeStorage.isEncryptionAvailable()) {
                throw new Error('PROXY.ENCRYPTION_UNAVAILABLE');
            }
            next.encryptedPassword = safeStorage
                .encryptString(config.password)
                .toString('base64');
        }
    }

    const target = filename();
    const temporary = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
    cache = undefined;
    try {
        renameSync(temporary, target);
    } catch (error) {
        try {
            unlinkSync(temporary);
        } catch {
            // The rename, not the cleanup, is the operation that mattered.
        }
        throw error;
    }
}
