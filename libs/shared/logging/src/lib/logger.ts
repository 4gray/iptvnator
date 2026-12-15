import { redactSensitiveData } from './redact-sensitive-data';

/**
 * The one sanctioned way for production code to write to the console. Every
 * argument goes through {@link redactSensitiveData} first, so credentials,
 * tokens, MAC addresses and URL userinfo never reach DevTools, the Electron
 * main-process stdout or a user's bug report. `no-console` is enforced
 * elsewhere (tools/eslint/check-console-usage.mjs).
 */
export interface Logger {
    debug: (...args: unknown[]) => void;
    info: (...args: unknown[]) => void;
    warn: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
}

/**
 * True only in an Angular production build (`ngDevMode === false`). The
 * Electron main process, its workers and Node tooling never define
 * `ngDevMode`, so they keep debug and info output.
 */
function isProductionBuild(): boolean {
    const globalWithNgDevMode = globalThis as typeof globalThis & {
        ngDevMode?: boolean;
    };

    return globalWithNgDevMode.ngDevMode === false;
}

function redactAll(args: unknown[]): unknown[] {
    return args.map((arg) => redactSensitiveData(arg));
}

/**
 * A console logger whose lines start with `[scope]`. `debug` and `info` are
 * silent in Angular production builds; `warn` and `error` always print.
 */
export function createLogger(scope: string): Logger {
    const prefix = `[${scope}]`;
    const debugEnabled = !isProductionBuild();

    return {
        debug: (...args: unknown[]) => {
            if (debugEnabled) {
                console.debug(prefix, ...redactAll(args));
            }
        },
        info: (...args: unknown[]) => {
            if (debugEnabled) {
                console.info(prefix, ...redactAll(args));
            }
        },
        warn: (...args: unknown[]) => {
            console.warn(prefix, ...redactAll(args));
        },
        error: (...args: unknown[]) => {
            console.error(prefix, ...redactAll(args));
        },
    };
}
