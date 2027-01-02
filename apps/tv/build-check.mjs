import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';

const require = createRequire(import.meta.url);
const parser = createRequire(require.resolve('eslint'))('espree');

export function verifyTvBundle(base) {
    const html = readFileSync(base + '/index.html', 'utf8');
    assert.match(html, /<script defer src="\.\/assets\/[^"]+\.js"/);
    assert.doesNotMatch(html, /type="module"|modulepreload|crossorigin/);
    const scripts = readdirSync(base + '/assets').filter((file) =>
        file.endsWith('.js')
    );
    assert.equal(
        scripts.length,
        1,
        'TV must ship one classic JavaScript bundle'
    );
    const code = readFileSync(base + '/assets/' + scripts[0], 'utf8');
    parser.parse(code, { ecmaVersion: 2016 });
    assert.doesNotMatch(
        code,
        /\\p\{[A-Za-z]+\}/,
        'TV bundle contains Unicode property escapes'
    );
    assert.doesNotMatch(
        code,
        /\bglobalThis\b|\bBigInt\b|Object\.fromEntries|\.flatMap\(|\.replaceAll\(|Promise\.allSettled/
    );
    // Vite inlines the stylesheet; the look-behind skips quoted JS colours.
    assert.doesNotMatch(
        code,
        /(?<!["'`])#(?:[\da-f]{8}|[\da-f]{4})(?=[\s,;)}])/i,
        'TV styles contain #rrggbbaa colours, which Chromium 53 cannot parse'
    );
    // The optional TS decoder stays out of the initial deferred script.
    // Verify separately rather than exempting it from the compatibility gate.
    const engine = readFileSync(base + '/engines/mpegts.js', 'utf8');
    parser.parse(engine, { ecmaVersion: 2016 });
    assert.doesNotMatch(engine, /\\p\{[A-Za-z]+\}/);
    assert.doesNotMatch(
        engine,
        /\bglobalThis\b|\bBigInt\b|Object\.fromEntries|\.flatMap\(|\.replaceAll\(|Promise\.allSettled/
    );
    assert.match(code, /\.\/engines\/mpegts\.js/);
    const hls = readFileSync(base + '/engines/hls.js', 'utf8');
    parser.parse(hls, { ecmaVersion: 2016 });
    assert.doesNotMatch(hls, /\\p\{[A-Za-z]+\}/);
    assert.doesNotMatch(
        hls,
        /\bglobalThis\b|\bBigInt\b|Object\.fromEntries|\.flatMap\(|\.replaceAll\(|Promise\.allSettled/
    );
    assert.match(code, /\.\/engines\/hls\.js/);
    return Buffer.byteLength(code);
}
