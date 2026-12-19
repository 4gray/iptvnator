#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    assertPreparedReleasesMatchChangelog,
    backfillIndex,
} from './release-index-changelog.mjs';
import {
    assertSeparateIndexPath,
    checkIndexFiles,
    readIndex,
    readReleaseFiles,
    writeIndex,
} from './release-index-store.mjs';
import { INDEX_PATH, serializeIndex } from './release-index.mjs';

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);

try {
    let check = false;
    let exportAll = false;
    let changelog = path.join(root, 'CHANGELOG.md');
    let output = path.join(root, INDEX_PATH);
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--') continue;
        if (args[i] === '--export') {
            exportAll = true;
            continue;
        }
        if (args[i] === '--check') {
            check = true;
            continue;
        }
        if (['--changelog', '--output'].includes(args[i])) {
            const value = args[++i];
            if (!value || value.startsWith('--'))
                throw new Error('Missing path argument');
            if (args[i - 1] === '--changelog') changelog = path.resolve(value);
            else output = path.resolve(value);
        } else throw new Error(`Unknown argument: ${args[i]}`);
    }
    assertSeparateIndexPath(output, path.join(root, INDEX_PATH));
    if (
        !check &&
        !exportAll &&
        changelog !== path.join(root, 'CHANGELOG.md') &&
        output === path.join(root, INDEX_PATH)
    ) {
        throw new Error(
            'Custom changelog previews require --output in a separate directory; the tracked archive only imports CHANGELOG.md.'
        );
    }
    if (exportAll) {
        if (check) throw new Error('--export and --check cannot be combined');
        const index = readIndex(output);
        if (output === path.join(root, INDEX_PATH)) {
            const content = readFileSync(
                path.join(root, 'CHANGELOG.md'),
                'utf8'
            );
            const expected = backfillIndex(content, index);
            assertPreparedReleasesMatchChangelog(content, expected, {
                rejectOverlappingPreviews: true,
            });
            if (serializeIndex(index) !== serializeIndex(expected))
                throw new Error(
                    'Release index is stale; run release:index:backfill before exporting.'
                );
        }
        process.stdout.write(serializeIndex(index));
    } else {
        const content = readFileSync(changelog, 'utf8');
        const index = backfillIndex(
            content,
            check ? readIndex(output) : readReleaseFiles(output)
        );
        if (check) {
            assertPreparedReleasesMatchChangelog(content, index, {
                rejectOverlappingPreviews:
                    output === path.join(root, INDEX_PATH),
            });
            checkIndexFiles(output, index);
            console.log(
                `Release index valid: ${index.releases.length} release sections.`
            );
        } else {
            writeIndex(output, index);
            console.log(
                `Indexed ${index.releases.length} release sections in ${output}`
            );
        }
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
