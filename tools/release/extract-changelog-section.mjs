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
import { markdownLines, trimBlankLines } from './changelog-markdown.mjs';

const workspaceRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);

export const RELEASE_HEADING =
    /^#{1,2}\s+(?:\[(\d+\.\d+\.\d+)\]\([^\n]*\)|(\d+\.\d+\.\d+))\s+\((\d{4}-\d{2}-\d{2})\)\s*$/;

export const INTERNAL_SUMMARY = '<summary>Internal changes</summary>';

const NOTE_FINGERPRINT = /^<!-- release-notes-digest: (.*?) -->$/;

const CLI_USAGE = 'Usage: extract-changelog-section.mjs [--public] <version>';

/** Exclusive boundary shared by extraction, replacement and historical imports. */
export function releaseSectionEnd(rows, start) {
    for (let index = start + 1; index < rows.length; index += 1) {
        const root = rows[index].root;
        if (root !== null && (/^#\s/.test(root) || RELEASE_HEADING.test(root)))
            return index;
    }
    return rows.length;
}

/** A current release starts at H1; legacy H2 releases still end its section. */
export function findReleaseSection(changelog, version) {
    const rows = markdownLines(changelog);
    const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const headingPattern = new RegExp(
        `^#\\s+\\[?${escapedVersion}\\]?\\s*[( ]`
    );
    const start = rows.findIndex(
        ({ root }) => root !== null && headingPattern.test(root)
    );
    return start === -1
        ? null
        : {
              lines: rows.map((row) => row.line),
              start,
              end: releaseSectionEnd(rows, start),
          };
}

/** Section body without its own H1 heading. */
export function extractSection(changelog, version) {
    const range = findReleaseSection(changelog, version);
    return range === null
        ? null
        : trimBlankLines(
              range.lines.slice(range.start + 1, range.end).join('\n')
          );
}

/** Recognize a standalone summary boundary, including an empty detailed appendix. */
export function splitGithubSummary(section) {
    const normalized = section.replace(/\r\n/g, '\n');
    const marker = markdownLines(normalized).find(
        (row) => row.root?.trim() === '<!-- end-github-summary -->'
    );
    if (!marker)
        return { summary: null, detailed: normalized, detailedOffset: 0 };
    return {
        summary: trimBlankLines(normalized.slice(0, marker.offset)),
        detailed: normalized.slice(marker.offset + marker.line.length),
        detailedOffset: marker.index,
    };
}

function withoutNoteFingerprint(section) {
    return markdownLines(section)
        .filter((row) => row.root === null || !NOTE_FINGERPRINT.test(row.root))
        .map((row) => row.line)
        .join('\n');
}

/** Proof of authored note metadata, independent of later Git reference resolution. */
export function readNoteFingerprint(section) {
    const proofs = markdownLines(section).flatMap((row) => {
        const match = row.root?.match(NOTE_FINGERPRINT);
        return match ? [match[1]] : [];
    });
    if (
        proofs.length > 1 ||
        (proofs.length === 1 && !/^[a-f0-9]{64}$/.test(proofs[0]))
    ) {
        throw new Error(
            'Invalid or duplicate changelog note-batch fingerprint.'
        );
    }
    return proofs[0] ?? null;
}

export function withNoteFingerprint(section, fingerprint) {
    if (!/^[a-f0-9]{64}$/.test(fingerprint))
        throw new Error('Invalid note-batch fingerprint.');
    return `${trimBlankLines(withoutNoteFingerprint(section))}\n\n<!-- release-notes-digest: ${fingerprint} -->`;
}

/** Private details ranges shared by archive verification and public extraction. */
export function internalDetailsRanges(rows) {
    const opens = (root) => /^<details(?:\s|>|$)/i.test(root ?? '');
    const closes = (root) => /^<\/details\s*>$/i.test(root ?? '');
    const ranges = [];
    for (let index = 0; index < rows.length; index += 1) {
        if (opens(rows[index].root?.trim())) {
            let depth = 1;
            let internal = false;
            let end = index + 1;
            for (; end < rows.length; end += 1) {
                const root = rows[end].root?.trim();
                if (opens(root)) depth += 1;
                else if (closes(root)) depth -= 1;
                else if (depth === 1 && root === INTERNAL_SUMMARY)
                    internal = true;
                if (!depth) break;
            }
            if (internal) {
                if (depth)
                    throw new Error(
                        'Unclosed internal changelog details block.'
                    );
                ranges.push({ start: index, end: end + 1 });
                index = end;
                continue;
            }
        }
    }
    return ranges;
}

function withoutInternalDetails(section) {
    const rows = markdownLines(section);
    const ranges = internalDetailsRanges(rows);
    return rows
        .filter(
            ({ index }) =>
                !ranges.some(({ start, end }) => index >= start && index < end)
        )
        .map(({ line }) => line)
        .join('\n');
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
        trimBlankLines(withoutInternalDetails(withoutNoteFingerprint(body)));
    const publicSummary = publicText(summary ?? '');
    return markdownLines(publicSummary).some(({ content }) => content.trim())
        ? publicSummary
        : publicText(detailed);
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
                'For an unpublished failed release, verify the exact tag and target, then remove that tag locally and remotely before regeneration.',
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
