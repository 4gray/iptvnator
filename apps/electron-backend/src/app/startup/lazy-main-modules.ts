/**
 * Dependencies the main process evaluates on first use instead of with the
 * deferred bootstrap.
 *
 * The deferred bootstrap runs while the window is loading, and the page load
 * waits for whatever the main thread does in that time. axios and
 * electron-updater each took tens of milliseconds to evaluate there, and a
 * launch needs neither before the window is up: axios is loaded by the first
 * request (`util/lazy-axios.ts`), electron-updater by the first update check,
 * which `AppUpdateService` runs after the window finished loading.
 */
import { loadAxios } from '../util/lazy-axios';

/** Kill switch: `1` evaluates both with the deferred bootstrap again. Remove in 0.29. */
export const LAZY_MAIN_MODULES_DISABLE_ENV =
    'IPTVNATOR_DISABLE_LAZY_MAIN_MODULES';

function electronUpdater(): typeof import('electron-updater') {
    return require('electron-updater') as typeof import('electron-updater');
}

/** The updater adapter `AppUpdateService` asks for when it first needs one. */
export function loadAutoUpdater() {
    return electronUpdater().autoUpdater;
}

/** Returns whether the kill switch made the bootstrap evaluate the modules. */
export function evaluateLazyMainModulesIfDisabled(
    env: NodeJS.ProcessEnv = process.env
): boolean {
    if (env[LAZY_MAIN_MODULES_DISABLE_ENV]?.trim() !== '1') {
        return false;
    }
    loadAxios();
    electronUpdater();
    return true;
}
