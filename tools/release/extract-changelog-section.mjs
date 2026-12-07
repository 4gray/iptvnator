#!/usr/bin/env node
/**
 * Prints the CHANGELOG.md section for one version to stdout.
 *
 *   node tools/release/extract-changelog-section.mjs 0.24.0
 *
 * Used by the tag-build release job to put the authored notes into the
 * GitHub release body. `.changes/*.md` files are consumed before the tag
 * exists, so at tag time the changelog section IS the authored source of
 * truth — this reads what the generator already wrote.
 *
 * Exits non-zero when the section is missing so a forgotten
 * `release:notes:changelog` fails the release instead of silently shipping
 * PR-title-only notes.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const workspaceRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);

export const RELEASE_HEADING =
    /^#{1,2}\s+(?:\[(\d+\.\d+\.\d+)\]\([^\n]*\)|(\d+\.\d+\.\d+))\s+\((\d{4}-\d{2}-\d{2})\)\s*$/;

const NOTE_FINGERPRINT = /^<!-- release-notes-digest: (.*?) -->$/gm;

const INTERNAL_DETAILS_BLOCK =
    /(?:^|\n\n)<details>\n<summary>Internal changes<\/summary>\n\n[\s\S]*?\n\n<\/details>(?=\n\n|$)/g;
const CLI_USAGE = 'Usage: extract-changelog-section.mjs [--public] <version>';

/** Exclusive boundary shared by extraction, replacement and historical imports. */
export function releaseSectionEnd(lines, start) {
    for (let index = start + 1; index < lines.length; index += 1) {
        if (/^#\s/.test(lines[index]) || RELEASE_HEADING.test(lines[index]))
            return index;
    }
    return lines.length;
}

/** A current release starts at H1; legacy H2 releases still end its section. */
export function findReleaseSection(changelog, version) {
    const lines = changelog.replace(/\r\n/g, '\n').split('\n');
    const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const headingPattern = new RegExp(
        `^#\\s+\\[?${escapedVersion}\\]?\\s*[( ]`
    );
    const start = lines.findIndex((line) => headingPattern.test(line));
    return start === -1
        ? null
        : { lines, start, end: releaseSectionEnd(lines, start) };
}

/**
 * @param {string} changelog full CHANGELOG.md content
 * @param {string} version bare semver, e.g. `0.24.0`
 * @returns {string | null} section body without its own H1 heading
 */
export function extractSection(changelog, version) {
    const range = findReleaseSection(changelog, version);
    return range === null
        ? null
        : range.lines
              .slice(range.start + 1, range.end)
              .join('\n')
              .trim();
}

/** Recognize a standalone summary boundary, including an empty detailed appendix. */
export function splitGithubSummary(section) {
    const marker =
        /(?:^|\n)[ \t]*<!-- end-github-summary -->[ \t]*(?=\n|$)/.exec(section);
    if (!marker) return { summary: null, detailed: section, detailedOffset: 0 };
    return {
        summary: section.slice(0, marker.index).trim(),
        detailed: section.slice(marker.index + marker[0].length),
        detailedOffset:
            section.slice(0, marker.index + marker[0].length).split('\n')
                .length - 1,
    };
}

/** Proof of authored note metadata, independent of later Git reference resolution. */
export function readNoteFingerprint(section) {
    const proofs = [...section.matchAll(NOTE_FINGERPRINT)];
    if (
        proofs.length > 1 ||
        (proofs.length === 1 && !/^[a-f0-9]{64}$/.test(proofs[0][1]))
    ) {
        throw new Error(
            'Invalid or duplicate changelog note-batch fingerprint.'
        );
    }
    return proofs[0]?.[1] ?? null;
}

export function withNoteFingerprint(section, fingerprint) {
    if (!/^[a-f0-9]{64}$/.test(fingerprint))
        throw new Error('Invalid note-batch fingerprint.');
    return `${section.replace(NOTE_FINGERPRINT, '').trim()}\n\n<!-- release-notes-digest: ${fingerprint} -->`;
}

/**
 * @param {string} changelog full CHANGELOG.md content
 * @param {string} version bare semver, e.g. `0.24.0`
 * @returns {string | null} public section body without internal details
 */
export function extractPublicSection(changelog, version) {
    const section = extractSection(changelog, version);

    if (section === null) return null;
    const { summary, detailed } = splitGithubSummary(section);
    const publicText = (body) =>
        body
            .replace(NOTE_FINGERPRINT, '')
            .trim()
            .replace(INTERNAL_DETAILS_BLOCK, '')
            .trim();
    return publicText(summary ?? '') || publicText(detailed);
}

export function parseExtractArguments(args) {
    const publicFlagCount = args.filter(
        (argument) => argument === '--public'
    ).length;
    const positional = args.filter((argument) => argument !== '--public');

    if (
        publicFlagCount > 1 ||
        positional.length !== 1 ||
        !/^\d+\.\d+\.\d+$/.test(positional[0])
    ) {
        return null;
    }

    return {
        version: positional[0],
        publicOnly: publicFlagCount === 1,
    };
}

export function runExtractorCli(changelog, args) {
    const options = parseExtractArguments(args);

    if (options === null) {
        return { exitCode: 2, stdout: '', stderr: `${CLI_USAGE}\n` };
    }

    const section = options.publicOnly
        ? extractPublicSection(changelog, options.version)
        : extractSection(changelog, options.version);

    if (section === null) {
        return {
            exitCode: 1,
            stdout: '',
            stderr: `${[
                `CHANGELOG.md has no section for ${options.version}.`,
                'The release flow writes it before tagging:',
                '  pnpm run release:notes:changelog',
                '  node tools/release/build-release-notes.mjs --consume',
                'Commit the changelog, then re-tag.',
            ].join('\n')}\n`,
        };
    }

    if (section === '' && !options.publicOnly) {
        return {
            exitCode: 1,
            stdout: '',
            stderr: `CHANGELOG.md section for ${options.version} is empty.\n`,
        };
    }

    return {
        exitCode: 0,
        stdout: section === '' ? '' : `${section}\n`,
        stderr: '',
    };
}

export function runExtractorProcess(args, readChangelog) {
    if (parseExtractArguments(args) === null) {
        return runExtractorCli('', args);
    }

    return runExtractorCli(readChangelog(), args);
}

function main() {
    const changelogPath = path.join(workspaceRoot, 'CHANGELOG.md');
    const result = runExtractorProcess(process.argv.slice(2), () =>
        readFileSync(changelogPath, 'utf8')
    );

    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    process.exitCode = result.exitCode;
}

// Allow importing extractSection from tests without running the CLI.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
    main();
}
