import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { tvScreenTexts } from './language-texts';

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

test('every fixed TV screen text is translated or listed as English only', () => {
    const { words, patterns } = load('de.json');
    const rules = patterns.map(([source]) => new RegExp(source));
    const englishOnly: string[] = JSON.parse(
        readFileSync('libs/tv/testing/language-english-only.json', 'utf8')
    );
    const known = (text: string): boolean =>
        Object.prototype.hasOwnProperty.call(words, text) ||
        rules.some((rule) => rule.test(text)) ||
        (text.includes(' · ') && text.split(' · ').every(known));
    const texts = tvScreenTexts();
    const missing = [...texts]
        .filter(([text]) => !known(text) && !englishOnly.includes(text))
        .map(([text, file]) => `${JSON.stringify(text)} in ${file}`);
    assert.deepEqual(
        missing,
        [],
        'Add these texts to every file in libs/tv/ui/src/languages, or to ' +
            'libs/tv/testing/language-english-only.json if they stay English'
    );
    assert.deepEqual(
        englishOnly.filter((text) => !texts.has(text) || known(text)),
        [],
        'language-english-only.json lists texts that are gone or translated'
    );
});
