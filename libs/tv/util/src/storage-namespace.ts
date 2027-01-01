declare const __TV_NIGHTLY_STORAGE_NAMESPACE__: string | undefined;
const NIGHTLY_SERVER_CLIENT_STORAGE = 'iptvnator-nightly-serverclient:';

/** webOS 4 may share file-origin browser storage across distinct app IDs.
 * The new variant has an immutable namespace, independent of release version.
 * Existing packages keep every existing key and never migrate implicitly. */
export function tvStorageKey(
    key: string,
    namespace = typeof __TV_NIGHTLY_STORAGE_NAMESPACE__ === 'undefined'
        ? ''
        : __TV_NIGHTLY_STORAGE_NAMESPACE__
) {
    if (namespace !== '' && namespace !== NIGHTLY_SERVER_CLIENT_STORAGE)
        throw new Error('Unknown TV storage namespace.');
    return namespace + key;
}
