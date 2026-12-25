import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

interface Texts {
    words: Record<string, string>;
    patterns: [string, string][];
}
const folder = 'libs/tv/ui/src/languages';
const files = readdirSync(folder);
const load = (file: string): Texts =>
    JSON.parse(readFileSync(`${folder}/${file}`, 'utf8'));

test('every TV language covers the same texts', () => {
    const expected = load(files[0]);
    for (const file of files) {
        const { words, patterns } = load(file);
        assert.deepEqual(
            Object.keys(words).sort(),
            Object.keys(expected.words).sort(),
            file
        );
        assert.deepEqual(
            patterns.map(([source]) => source),
            expected.patterns.map(([source]) => source),
            file
        );
        for (const text of Object.values(words)) assert.ok(text.trim(), file);
    }
});

test('TV language patterns only use groups they capture', () => {
    for (const file of files)
        for (const [source, build] of load(file).patterns) {
            const groups = new RegExp(`${source}|`).exec('')!.length - 1;
            for (const [, group] of build.matchAll(/\{t?(\d)\}/g))
                assert.ok(Number(group) <= groups, `${file}: ${source}`);
        }
});
