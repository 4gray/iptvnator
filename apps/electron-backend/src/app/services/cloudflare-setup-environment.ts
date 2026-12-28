import { accessSync, constants } from 'node:fs';
import { join } from 'node:path';

const systemDirectories = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];

/** cf uses secret-tool on Linux and must never fall back to plaintext. */
export function hasCloudflareKeyringHelper(
    platform = process.platform
): boolean {
    return (
        platform !== 'linux' ||
        systemDirectories.some((path) => {
            try {
                accessSync(join(path, 'secret-tool'), constants.X_OK);
                return true;
            } catch {
                return false;
            }
        })
    );
}

/** Do not inherit secrets, API overrides, proxy credentials, debug flags, or PATH. */
export function isolatedCloudflareEnvironment(
    directory: string,
    platform = process.platform,
    source: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
    const systemRoot = source.SystemRoot ?? source.WINDIR;
    const systemPath =
        platform === 'win32' && systemRoot
            ? `${join(systemRoot, 'System32')};${systemRoot}`
            : systemDirectories.join(':');
    const session: NodeJS.ProcessEnv = {};
    if (platform === 'linux') {
        const address = source.DBUS_SESSION_BUS_ADDRESS;
        if (address && /^unix:(?:path=\/|abstract=)[^;]+$/.test(address))
            session.DBUS_SESSION_BUS_ADDRESS = address;
        if (source.XDG_RUNTIME_DIR?.startsWith('/'))
            session.XDG_RUNTIME_DIR = source.XDG_RUNTIME_DIR;
        if (source.DISPLAY && /^:\d+(?:\.\d+)?$/.test(source.DISPLAY))
            session.DISPLAY = source.DISPLAY;
    }
    return {
        ...session,
        ...(systemRoot ? { SystemRoot: systemRoot, WINDIR: systemRoot } : {}),
        PATH: systemPath,
        USERPROFILE: directory,
        HOME: directory,
        APPDATA: directory,
        LOCALAPPDATA: directory,
        XDG_CONFIG_HOME: join(directory, 'config'),
        XDG_CACHE_HOME: join(directory, 'cache'),
        TEMP: directory,
        TMP: directory,
        TMPDIR: directory,
        NO_COLOR: '1',
        CF_QUIET: '1',
        CF_SEND_TELEMETRY: 'false',
        DO_NOT_TRACK: '1',
        // Fail rather than falling back to plaintext credentials.
        CLOUDFLARE_AUTH_USE_KEYRING: 'true',
    };
}
