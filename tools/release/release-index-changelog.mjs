import { markdownLines } from './changelog-markdown.mjs';
import {
    archivedLinks,
    archivedNotes,
    assertNotesIndexed,
    digest,
    emptyIndex,
    noteFingerprint,
    releaseFromNotes,
    upsertRelease,
    validateReleaseIdentity,
} from './release-index.mjs';
import { REPO_URL } from './release-notes.mjs';
import { formatReferences, oneLine } from './release-notes-render.mjs';
import {
    extractSection,
    extractPublicSection,
    INTERNAL_SUMMARY,
    internalDetailsRanges,
    RELEASE_HEADING,
    releaseSectionEnd,
    readNoteFingerprint,
    splitGithubSummary,
} from './extract-changelog-section.mjs';

const TYPES = new Map([
    ['Features', 'feature'],
    ['Fixes', 'fix'],
    ['Bug Fixes', 'fix'],
    ['Performance', 'perf'],
    ['Performance Improvements', 'perf'],
    ['Breaking changes', 'breaking'],
    ['Important change', 'breaking'],
    ['Internal', 'internal'],
    ['Reverts', 'revert'],
]);

function references(body, kind) {
    const expression = new RegExp(
        `${REPO_URL.replaceAll('.', '\\.')}/${kind}/(?:\\*\\*)?(${kind === 'commit' ? '[a-f0-9]{7,40}' : '\\d+'})(?=[*)/#?\\s]|$)`,
        'g'
    );
    return [
        ...new Set(
            [...body.matchAll(expression)].map((m) =>
                kind === 'commit' ? m[1] : Number(m[1])
            )
        ),
    ];
}

function parseEntries(lines, offset) {
    const entries = [];
    let type = null;
    const rows = markdownLines(lines);
    const privateRanges = internalDetailsRanges(rows);
    let include = !rows.some(
        ({ root }) =>
            root !== null &&
            (/^#{2,6}\s+/.test(root) || root.trim() === INTERNAL_SUMMARY)
    );
    let pending = null;
    const flush = () => {
        if (!pending) return;
        const raw = pending.lines.join(' ').trim();
        const scoped =
            raw.match(/^\*\*([^*]+)\*\*\s+—\s+([\s\S]*)$/) ||
            raw.match(/^\*\*([^*]+):\*\*\s+([\s\S]*)$/);
        const area = scoped?.[1] ?? null;
        entries.push({
            id: `changelog:${pending.line}:${digest(raw).slice(0, 16)}`,
            type,
            area,
            body: scoped?.[2] ?? raw,
            issues: references(raw, 'issues'),
            pullRequests: references(raw, 'pull'),
            commits: references(raw, 'commit'),
            highlight: null,
            screenshot: null,
            sectionLine: pending.line,
            unavailableFields: [
                'highlight',
                'screenshot',
                'notePath',
                ...(area ? [] : ['area']),
                ...(type ? [] : ['type']),
            ],
        });
        pending = null;
    };
    for (const {
        index,
        content: line,
        line: original,
        root,
        fenced,
        quoted,
        indented,
        topLevelBullet,
    } of rows) {
        if (fenced || quoted || (indented && !pending)) {
            flush();
            continue;
        }
        if (!line.trim() && original.trim()) continue;
        const heading = root?.match(/^#{2,6}\s+(.+)$/);
        const title = heading?.[1].replace(/[ \t]+#+[ \t]*$/, '').trim();
        const summary = root?.trim() === INTERNAL_SUMMARY;
        const privateBlock = privateRanges.some(
            ({ start, end }) => index > start && index < end
        );
        const internal = summary && privateBlock;
        if (
            heading ||
            summary ||
            (root !== null && /^\s*<\/?details>/.test(line)) ||
            !line.trim()
        ) {
            flush();
            if (heading || summary) {
                type = internal ? 'internal' : (TYPES.get(title) ?? null);
                if (type === 'internal' && !privateBlock) type = null;
                if (privateBlock && type !== 'internal') type = 'internal';
                include = summary || TYPES.has(title);
            }
            if (/^\s*<\/details>/.test(line)) {
                type = null;
                include = false;
            }
            continue;
        }
        if (topLevelBullet && /^ {0,3}(?:[-*+]|\d{1,9}[.)])\s*$/.test(line)) {
            flush();
            continue;
        }
        const bullet = topLevelBullet
            ? line.match(/^ {0,3}[-*+]\s+(.+)$/)
            : null;
        if (bullet && include) {
            flush();
            pending = { lines: [bullet[1]], line: offset + index + 1 };
        } else if (pending && /^\s+\S/.test(line)) {
            pending.lines.push(line.trim());
        } else if (include && type === 'breaking' && !line.startsWith('<')) {
            if (!pending) pending = { lines: [], line: offset + index + 1 };
            pending.lines.push(line.trim());
        }
    }
    flush();
    return entries;
}

export function releasesFromChangelog(changelog) {
    const rows = markdownLines(changelog);
    const lines = rows.map((row) => row.line);
    const headings = rows.flatMap(({ root, index }) => {
        const match = root?.match(RELEASE_HEADING);
        return match
            ? [{ index, version: match[1] ?? match[2], date: match[3] }]
            : [];
    });
    const seen = new Set();
    return headings.map((heading) => {
        validateReleaseIdentity(heading.version, heading.date);
        if (seen.has(heading.version))
            throw new Error(`Duplicate changelog release: ${heading.version}`);
        seen.add(heading.version);
        const end = releaseSectionEnd(rows, heading.index);
        const section = lines.slice(heading.index, end);
        const noteDigest = readNoteFingerprint(section.join('\n'));
        const { detailed, detailedOffset } = splitGithubSummary(
            section.slice(1).join('\n')
        );
        return {
            version: heading.version,
            date: heading.date,
            tag: `v${heading.version}`,
            source: {
                kind: 'changelog',
                path: 'CHANGELOG.md',
                digest: digest(section.join('\n').trim()),
                ...(noteDigest ? { noteDigest } : {}),
            },
            entries: parseEntries(detailed.split('\n'), 1 + detailedOffset).map(
                (entry) => ({
                    ...entry,
                    body: entry.body.replace(
                        /\s+— contributed by @[A-Za-z0-9][A-Za-z0-9-]*\.?/g,
                        '.'
                    ),
                })
            ),
        };
    });
}

export function backfillIndex(changelog, index = emptyIndex()) {
    const releases = releasesFromChangelog(changelog);
    if (releases.length === 0)
        throw new Error('No release sections found in changelog');
    const versions = new Set(releases.map((release) => release.version));
    const missing = index.releases.filter(
        (release) =>
            release.source.kind === 'changelog' &&
            !versions.has(release.version)
    );
    if (missing.length) {
        throw new Error(
            `Missing changelog source sections: ${missing.map((release) => release.version).join(', ')}`
        );
    }
    for (const release of releases) {
        // A lossy historical import must never replace original note metadata.
        if (
            index.releases.find((r) => r.version === release.version)?.source
                .kind === 'changelog' ||
            !index.releases.some((r) => r.version === release.version)
        ) {
            index = upsertRelease(index, release);
        }
    }
    return index;
}

function preparedEntries(changelog, version) {
    const extracted = extractSection(changelog, version);
    if (extracted === null) {
        throw new Error(
            `Changelog for ${version} is missing or stale for the tag build extractor. Regenerate its level-one release heading before --consume.`
        );
    }
    // Consumption must also leave a section the tag-build public extractor can read.
    extractPublicSection(changelog, version);
    return {
        entries: parseEntries(
            splitGithubSummary(extracted).detailed.split('\n'),
            1
        ),
        fingerprint: readNoteFingerprint(extracted),
    };
}

/** Editorial introductions may change, but every generated note must remain. */
export function assertChangelogMatchesNotes(
    changelog,
    expected,
    { exact = false, checkDate = false } = {}
) {
    // Compare against structured metadata, never another parse that could omit notes.
    const links = archivedLinks(expected);
    const expectedEntries = archivedNotes(expected).map((note) => ({
        ...note,
        body: oneLine(note.body) + formatReferences(note, links),
    }));
    const { entries: actual, fingerprint } = preparedEntries(
        changelog,
        expected.version
    );
    const expectedFingerprint = expected.source.digest;
    if (
        fingerprint &&
        expectedFingerprint &&
        fingerprint !== expectedFingerprint
    ) {
        throw new Error(
            `Changelog for ${expected.version} is missing or stale for its archived note metadata. Regenerate the changelog and index together.`
        );
    }
    if (
        checkDate &&
        releasesFromChangelog(changelog).find(
            (release) => release.version === expected.version
        )?.date !== expected.date
    ) {
        throw new Error(
            `Changelog for ${expected.version} has a missing or stale release date; expected ${expected.date}. Regenerate the changelog and index together.`
        );
    }
    if (exact && actual.length !== expectedEntries.length) {
        throw new Error(
            `Changelog for ${expected.version} differs from the complete note batch; cannot recover its index.`
        );
    }
    const key = (entry) => JSON.stringify([entry.type, entry.area, entry.body]);
    const counts = new Map();
    for (const entry of actual)
        counts.set(key(entry), (counts.get(key(entry)) ?? 0) + 1);
    for (const entry of expectedEntries) {
        const remaining = counts.get(key(entry)) ?? 0;
        if (remaining === 0)
            throw new Error(
                `Changelog for ${expected.version} is missing or stale. Run release:notes:changelog before --consume.`
            );
        counts.set(key(entry), remaining - 1);
    }
}

/** Recovery keeps authored prose/issues exact while Git-derived links may change. */
export function assertChangelogRecoversNotes(
    changelog,
    notes,
    version,
    links = new Map()
) {
    const { entries, fingerprint } = preparedEntries(changelog, version);
    if (!fingerprint) {
        const date = releasesFromChangelog(changelog).find(
            (release) => release.version === version
        ).date;
        assertChangelogMatchesNotes(
            changelog,
            releaseFromNotes(notes, { version, date, links }),
            { exact: true }
        );
        return;
    }
    if (fingerprint !== noteFingerprint(notes)) {
        throw new Error(
            `Changelog for ${version} differs from the complete note batch; cannot recover its index.`
        );
    }
    const choices = notes.map((note) =>
        entries.flatMap((entry, index) => {
            if (entry.type !== note.type || entry.area !== note.area) return [];
            const references = [
                null,
                ...entry.pullRequests.map((pr) => ({ pr })),
                ...entry.commits.map((commit) => ({ commit })),
            ];
            return references.some(
                (reference) =>
                    entry.body ===
                    oneLine(note.body) +
                        formatReferences(
                            note,
                            reference
                                ? new Map([[note.sourcePath, reference]])
                                : new Map()
                        )
            )
                ? [index]
                : [];
        })
    );
    const assigned = new Map();
    const assign = (note, seen) => {
        for (const entry of choices[note]) {
            if (seen.has(entry)) continue;
            seen.add(entry);
            if (!assigned.has(entry) || assign(assigned.get(entry), seen)) {
                assigned.set(entry, note);
                return true;
            }
        }
        return false;
    };
    if (
        entries.length !== notes.length ||
        notes.some((_, index) => !assign(index, new Set()))
    ) {
        throw new Error(
            `Changelog for ${version} differs from the complete note batch; cannot recover its index.`
        );
    }
}

/** A prepared archive is useful only while the tag build can still read its notes. */
export function assertPreparedReleasesMatchChangelog(
    changelog,
    index,
    { rejectOverlappingPreviews = false } = {}
) {
    const sections = rejectOverlappingPreviews
        ? releasesFromChangelog(changelog)
        : [];
    const versions = new Set(sections.map((release) => release.version));
    for (const section of sections) {
        if (!section.source.noteDigest) continue;
        const archived = index.releases.find(
            (release) => release.version === section.version
        );
        if (
            archived?.source.kind !== 'notes' ||
            archived.source.changelogPrepared === false ||
            archived.source.digest !== section.source.noteDigest
        ) {
            throw new Error(
                `Release preparation for ${section.version} is incomplete: its fingerprinted changelog needs the original note archive. Regenerate from the complete original notes.`
            );
        }
    }
    for (const release of index.releases) {
        if (release.source.kind !== 'notes') continue;
        if (release.source.changelogPrepared === false) {
            if (versions.has(release.version))
                throw new Error(
                    `Release preparation for ${release.version} is incomplete: its archive is still an index-only preview. Regenerate the changelog and index together.`
                );
            continue;
        }
        assertNotesIndexed(index, archivedNotes(release), release.version);
        assertChangelogMatchesNotes(changelog, release, { checkDate: true });
    }
}
