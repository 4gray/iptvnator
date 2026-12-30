import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const config = readFileSync(
    new URL('../../docker/nginx.conf', import.meta.url),
    'utf8'
);

/** Directives directly inside `server`, without the nested location blocks. */
function serverDirectives(source) {
    const body = source
        .replace(/#.*$/gm, '')
        .replace(/\$\{\w+\}/g, 'value')
        .replace(/^\s*server\s*\{/, '')
        .replace(/\}\s*$/, '');
    let flat = body;
    let previous;
    do {
        previous = flat;
        flat = flat.replace(/location[^{}]*\{[^{}]*\}/g, '');
    } while (flat !== previous);
    return new Map(
        flat
            .split(';')
            .map((line) => line.trim().split(/\s+/))
            .filter(([name]) => name)
            .map(([name, ...values]) => [name, values])
    );
}

test('the self-hosted PWA serves its static files compressed', () => {
    const directives = serverDirectives(config);

    assert.deepEqual(directives.get('gzip'), ['on']);
    // Requests that arrive through another reverse proxy carry `Via`.
    assert.deepEqual(directives.get('gzip_proxied'), ['any']);
    assert.deepEqual(directives.get('gzip_min_length'), ['1024']);
    // nginx always compresses text/html; the rest must be listed.
    assert.deepEqual(directives.get('gzip_types')?.toSorted(), [
        'application/javascript',
        'application/json',
        'image/svg+xml',
        'text/css',
        'text/javascript',
    ]);
});
