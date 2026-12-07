import {
    archivedLinks,
    archivedNotes,
    assertNotesIndexed,
    digest,
    emptyIndex,
    upsertRelease,
    validateReleaseIdentity,
} from './release-index.mjs';
import { REPO_URL } from './release-notes.mjs';
import { renderChangelogSection } from './release-notes-render.mjs';
import {
    extractSection,
    splitGithubSummary,
} from './extract-changelog-section.mjs';

const RELEASE_HEADING =
    /^#{1,2}\s+(?:\[(\d+\.\d+\.\d+)\]\([^\n]*\)|(\d+\.\d+\.\d+))\s+\((\d{4}-\d{2}-\d{2})\)\s*$/;
const INTERNAL_SUMMARY = /^\s*<summary>\s*Internal changes\s*<\/summary>\s*$/;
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
    let include = !lines.some(
        (line) => /^#{2,6}\s+/.test(line) || INTERNAL_SUMMARY.test(line)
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
    for (const [index, line] of lines.entries()) {
        const heading = line.match(/^#{2,6}\s+(.+)$/);
        const internal = INTERNAL_SUMMARY.test(line);
        if (
            heading ||
            internal ||
            /^\s*<\/?details>/.test(line) ||
            !line.trim()
        ) {
            flush();
            if (heading || internal) {
                type = internal ? 'internal' : (TYPES.get(heading[1]) ?? null);
                include = internal || TYPES.has(heading[1]);
            }
            if (/^\s*<\/details>/.test(line)) {
                type = null;
                include = false;
            }
            continue;
        }
        const bullet = line.match(/^[-*]\s+(.+)$/);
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
    const lines = changelog.replace(/\r\n/g, '\n').split('\n');
    const headings = lines.flatMap((line, index) => {
        const match = line.match(RELEASE_HEADING);
        return match
            ? [{ index, version: match[1] ?? match[2], date: match[3] }]
            : [];
    });
    const seen = new Set();
    return headings.map((heading, index) => {
        validateReleaseIdentity(heading.version, heading.date);
        if (seen.has(heading.version))
            throw new Error(`Duplicate changelog release: ${heading.version}`);
        seen.add(heading.version);
        const end = headings[index + 1]?.index ?? lines.length;
        const section = lines.slice(heading.index, end);
        return {
            version: heading.version,
            date: heading.date,
            tag: `v${heading.version}`,
            source: {
                kind: 'changelog',
                path: 'CHANGELOG.md',
                digest: digest(section.join('\n').trim()),
            },
            entries: parseEntries(section.slice(1), 1),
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

/** Editorial introductions may change, but every generated note must remain. */
export function assertChangelogMatchesNotes(
    changelog,
    generatedSection,
    { exact = false, checkDate = false } = {}
) {
    const expected = releasesFromChangelog(generatedSection)[0];
    const extracted = extractSection(changelog, expected.version);
    if (extracted === null) {
        throw new Error(
            `Changelog for ${expected.version} is missing or stale for the tag build extractor. Regenerate its level-one release heading before --consume.`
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
    const { detailed } = splitGithubSummary(extracted);
    const actual = parseEntries(detailed.split('\n'), 1);
    if (exact && actual.length !== expected.entries.length) {
        throw new Error(
            `Changelog for ${expected.version} differs from the complete note batch; cannot recover its index.`
        );
    }
    const key = (entry) => JSON.stringify([entry.type, entry.area, entry.body]);
    const counts = new Map();
    for (const entry of actual)
        counts.set(key(entry), (counts.get(key(entry)) ?? 0) + 1);
    for (const entry of expected.entries) {
        const remaining = counts.get(key(entry)) ?? 0;
        if (remaining === 0)
            throw new Error(
                `Changelog for ${expected.version} is missing or stale. Run release:notes:changelog before --consume.`
            );
        counts.set(key(entry), remaining - 1);
    }
}

export function indexedChangelogSection(release) {
    return renderChangelogSection(archivedNotes(release), {
        version: release.version,
        date: release.date,
        links: archivedLinks(release),
    });
}

/** A prepared archive is useful only while the tag build can still read its notes. */
export function assertPreparedReleasesMatchChangelog(changelog, index) {
    for (const release of index.releases) {
        if (
            release.source.kind !== 'notes' ||
            release.source.changelogPrepared === false
        )
            continue;
        assertNotesIndexed(index, archivedNotes(release), release.version);
        assertChangelogMatchesNotes(
            changelog,
            indexedChangelogSection(release),
            { checkDate: true }
        );
    }
}
