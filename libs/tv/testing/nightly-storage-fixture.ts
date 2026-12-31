// node:test runs this file's consumer in its own process. Set the simulated
// build constant before the first static import of data-access evaluates its
// module-level database names. The consumer restores the previous descriptor.
const scope = globalThis as Record<string, unknown>;
const name = '__TV_NIGHTLY_STORAGE_NAMESPACE__';
const previous = Object.getOwnPropertyDescriptor(scope, name);
Object.defineProperty(scope, name, {
    configurable: true,
    value: 'iptvnator-nightly-serverclient:',
});

export function restoreNightlyStorageNamespace() {
    if (previous) Object.defineProperty(scope, name, previous);
    else Reflect.deleteProperty(scope, name);
}
