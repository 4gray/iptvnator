import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { legacySha2Constants } from './legacy-sha2.ts';

const require = createRequire(import.meta.url);
const file = require.resolve('@noble/hashes/sha2.js');
const source = readFileSync(file, 'utf8');

test('pinned noble SHA2 legacy transform fences changed dependency and only targets SHA2', () => {
    assert.equal(legacySha2Constants(source, '/other/sha2.js'), undefined);
    assert.throws(() =>
        legacySha2Constants(
            source.replace('const big = BigInt;', 'const big = BigInt ;'),
            file
        )
    );
    const transformed = legacySha2Constants(source, file);
    assert.ok(transformed);
    assert.doesNotMatch(transformed, /\bBigInt\b/);
});

test('all SHA2 variants retain exact cryptographic digest vectors without BigInt', async () => {
    const transformed = legacySha2Constants(source, file);
    const result = await build({
        stdin: { contents: transformed, resolveDir: dirname(file) },
        bundle: true,
        format: 'iife',
        globalName: 'sha2',
        platform: 'browser',
        target: 'chrome53',
        write: false,
    });
    const sandbox = { BigInt: undefined, TextEncoder, TextDecoder };
    runInNewContext(result.outputFiles[0].text, sandbox);
    const variants = {
        sha224: 'sha224',
        sha256: 'sha256',
        sha384: 'sha384',
        sha512: 'sha512',
        sha512_224: 'sha512-224',
        sha512_256: 'sha512-256',
    };
    for (const [name, algorithm] of Object.entries(variants)) {
        for (const data of [
            Buffer.alloc(0),
            Buffer.from('abc'),
            Buffer.from('iptvnator/tv/profile-sync/v1\0synthetic-owner'),
            Buffer.alloc(127, 0xab),
            Buffer.alloc(128, 0xcd),
            Buffer.alloc(4096, 0xef),
        ]) {
            assert.equal(
                Buffer.from(sandbox.sha2[name](new Uint8Array(data))).toString(
                    'hex'
                ),
                createHash(algorithm).update(data).digest('hex'),
                `${name} ${data.length} bytes`
            );
        }
    }
});
