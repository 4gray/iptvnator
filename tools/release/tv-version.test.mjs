import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applyTvVersion, tvVersionProblem } from './tv-version.mjs';

const read = (path) =>
    JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));

test('accepts release versions that webOS and Tizen both install', () => {
    for (const version of ['0.26.0', '1.0.0', '255.255.65535']) {
        assert.equal(tvVersionProblem(version), null, version);
    }
});

test('rejects suffixes, leading zeros, missing parts and Tizen overflows', () => {
    for (const version of [
        '0.27.0-nightly.20261211.5',
        '0.26',
        '0.026.0',
        '1.2.3.4',
        '256.0.0',
        '0.256.0',
        '0.1.65536',
        '',
        undefined,
    ]) {
        assert.notEqual(tvVersionProblem(version), null, String(version));
    }
});

test('rewrites only the version line of appinfo.json', () => {
    const text = '{\n    "id": "x",\n    "version": "0.1.25",\n    "vendor": "y"\n}\n';
    assert.equal(
        applyTvVersion(text, '0.26.0'),
        '{\n    "id": "x",\n    "version": "0.26.0",\n    "vendor": "y"\n}\n'
    );
    assert.throws(() => applyTvVersion('{}', '0.26.0'));
});

test('the TV packages carry the release version from package.json', () => {
    assert.equal(
        read('apps/tv/public/appinfo.json').version,
        read('package.json').version,
        'run: node tools/release/tv-version.mjs --apply'
    );
});
