/**
 * Proxy configuration for the desktop app (issue #153).
 *
 * This is device-local: it is stored by the main process (the password with
 * Electron `safeStorage`) and is never part of the synced `Settings` object,
 * never written to a backup, and never included in an export. Keeping it out
 * of `Settings` is what guarantees that, so proxy config must not be added to
 * the settings interface.
 */

/**
 * - `off`: direct everywhere. Environment proxy variables are ignored.
 * - `system`: today's behaviour. The renderer follows the OS proxy; the
 *   main-process axios layer follows the `HTTP_PROXY` / `HTTPS_PROXY`
 *   environment variables. This is the default so existing installs are
 *   unchanged.
 * - `manual`: use the proxy in {@link ProxyConfig.url}.
 */
export type ProxyMode = 'off' | 'system' | 'manual';

/**
 * The mode the request layer and the workers act on. `blocked` is never stored
 * or offered to the user: it means `proxy.json` exists but cannot be read, so
 * the chosen proxy is unknown and requests must fail instead of connecting
 * directly and revealing the user's address.
 */
export type RequestProxyMode = ProxyMode | 'blocked';

/**
 * The persisted proxy configuration.
 *
 * `scope` is fixed to `'global'` for now. It is present so a later per-source
 * override can be added without a data migration (issue #153, point 8): a
 * per-source entry becomes another record keyed by source id alongside this
 * one, and readers already branch on `scope`.
 */
export interface ProxyConfig {
    mode: ProxyMode;
    /**
     * Manual mode only. One of `http://`, `https://`, `socks://`, `socks5://`
     * or `socks5h://`, written as `scheme://host:port`. Credentials never live
     * in the URL: they are held in `username` and `password` so the password
     * can be encrypted at rest and kept out of any process argument list.
     */
    url?: string;
    /** Manual mode only. Proxy authentication user. */
    username?: string;
    /**
     * Manual mode only. Proxy authentication password. Persisted encrypted with
     * `safeStorage`; it is present on this object only in transit between the
     * settings form and the store, and in the {@link ResolvedProxy} handed to
     * the request layer. It is never synced, backed up or exported.
     */
    password?: string;
    /**
     * Hosts that bypass the proxy and connect directly. Matched the same way as
     * the environment `no_proxy` list already honoured by the request layer.
     */
    bypass?: string[];
    /** Reserved. Always `'global'` until per-source overrides land. */
    scope?: 'global';
}

/**
 * The proxy as the request layer and the worker threads need it: a single
 * resolved upstream URL plus optional credentials and the bypass list. Workers
 * cannot reach the main-process `safeStorage`, so the decrypted password is
 * passed to them in this object through `workerData` (in-process memory, never
 * written to disk).
 *
 * For a SOCKS upstream the `url` carries the `socks5h://` scheme so the proxy
 * resolves the hostname remotely. Local DNS must not be used while a manual
 * proxy is on (issue #153, point 2): some blocking networks answer a private
 * address for a blocked host, which the request layer would reject before the
 * proxy is ever tried.
 */
export interface ResolvedProxy {
    url: string;
    username?: string;
    password?: string;
    bypass: string[];
}

/**
 * What the renderer reads back for the settings form: the stored configuration
 * with the password omitted, plus whether a password is on file so the form can
 * show that one is set without ever receiving it.
 */
export interface ProxyConfigState {
    config: ProxyConfig | null;
    passwordSet: boolean;
    /** Why the present proxy file could not be read, or absent when it is valid (issue #153). */
    error?: string | null;
}

/** Result of the settings "test" button for a proxy configuration. */
export interface ProxyTestResult {
    ok: boolean;
    /** HTTP status of the reachability probe when it completed. */
    status?: number;
    /** Failure reason when `ok` is false. */
    error?: string;
}
