import { spawnSync } from 'node:child_process';

function defaultRunNm(dylibPath) {
    const result = spawnSync('nm', ['-m', '-u', dylibPath], {
        encoding: 'utf8',
        stdio: 'pipe',
    });
    if (result.error) {
        throw result.error;
    }
    return {
        status: result.status,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? '',
    };
}

/**
 * A dylib linked with -undefined dynamic_lookup resolves a missing symbol to
 * NULL at load time and crashes on first call (#2487). Returns one error per
 * unresolved symbol, or per dylib `nm -m -u` could not inspect.
 */
export function findUnresolvedRuntimeSymbols(
    dylibPaths,
    { runNm = defaultRunNm } = {}
) {
    const errors = [];
    for (const dylibPath of dylibPaths) {
        const result = runNm(dylibPath);
        if (result.status !== 0) {
            errors.push(`Unable to inspect ${dylibPath}: ${result.stderr}`);
            continue;
        }
        for (const line of result.stdout.split(/\r?\n/)) {
            if (line.includes('(dynamically looked up)')) {
                errors.push(`${dylibPath}: unresolved ${line.trim()}`);
            }
        }
    }
    return errors;
}

/** Throws when any runtime dylib has an unresolved symbol. */
export function assertNoUnresolvedRuntimeSymbols(dylibPaths, options) {
    const errors = findUnresolvedRuntimeSymbols(dylibPaths, options);
    if (errors.length > 0) {
        throw new Error(
            ['Embedded MPV runtime symbol validation failed.', ...errors].join(
                '\n'
            )
        );
    }
}
