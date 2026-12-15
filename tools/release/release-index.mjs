import { createHash } from 'node:crypto';
import path from 'node:path';
import { NOTE_TYPES, REPO_URL } from './release-notes.mjs';
import { validateExternalEvidence } from './release-index-evidence.mjs';

export const INDEX_PATH = 'tools/release/release-index.json';
export const HISTORY_LIMITATIONS = [
    'History combines changelog sections and curated published announcements; absent versions are not inferred.',
    'Changelog entries do not recover note filenames, highlights or screenshot metadata.',
    'References and release headings do not prove complete issue resolution or publication; verify Git tags and GitHub releases.',
];

export function digest(value) {
    return createHash('sha256').update(value).digest('hex');
}

export function emptyIndex() {
    return {
        schemaVersion: 1,
        repository: REPO_URL,
        historyLimitations: HISTORY_LIMITATIONS,
        releases: [],
    };
}

export function validateReleaseIdentity(version, date) {
    if (
        !/^\d+\.\d+\.\d+$/.test(version) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        Number.isNaN(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date
    ) {
        throw new Error(`Invalid release identity: ${version} (${date})`);
    }
}

export function validateIndex(index) {
    if (
        index?.schemaVersion !== 1 ||
        index.repository !== REPO_URL ||
        !Array.isArray(index.releases) ||
        !Array.isArray(index.historyLimitations)
    ) {
        throw new Error('Invalid release index schema or repository');
    }
    const versions = new Set();
    for (const release of index.releases) {
        validateReleaseIdentity(release.version, release.date);
        if (
            versions.has(release.version) ||
            release.tag !== `v${release.version}` ||
            !['notes', 'changelog', 'external'].includes(
                release.source?.kind
            ) ||
            !/^[a-f0-9]{64}$/.test(release.source?.digest) ||
            !Array.isArray(release.entries)
        ) {
            throw new Error(`Invalid or duplicate release: ${release.version}`);
        }
        versions.add(release.version);
        if (
            release.source.noteDigest !== undefined &&
            (release.source.kind !== 'changelog' ||
                typeof release.source.noteDigest !== 'string' ||
                !/^[a-f0-9]{64}$/.test(release.source.noteDigest))
        ) {
            throw new Error(
                `Invalid changelog note fingerprint: ${release.version}`
            );
        }
        if (release.source.kind === 'external')
            validateExternalEvidence(release);
        if (
            release.source.kind === 'notes' &&
            release.source.changelogPrepared !== undefined &&
            typeof release.source.changelogPrepared !== 'boolean'
        ) {
            throw new Error(
                `Invalid note preparation state: ${release.version}`
            );
        }
        const ids = new Set();
        for (const entry of release.entries) {
            if (
                typeof entry.id !== 'string' ||
                ids.has(entry.id) ||
                typeof entry.body !== 'string' ||
                !entry.body.trim() ||
                ![...NOTE_TYPES, 'revert', null].includes(entry.type) ||
                !(entry.area === null || typeof entry.area === 'string') ||
                !Array.isArray(entry.issues) ||
                !Array.isArray(entry.pullRequests) ||
                ![...entry.issues, ...entry.pullRequests].every(
                    (n) => Number.isSafeInteger(n) && n > 0
                ) ||
                !Array.isArray(entry.commits) ||
                !entry.commits.every((c) => /^[a-f0-9]{7,40}$/.test(c)) ||
                !Array.isArray(entry.unavailableFields) ||
                !entry.unavailableFields.every(
                    (field) => typeof field === 'string'
                ) ||
                ![entry.highlight, entry.screenshot].every(
                    (value) => value === null || typeof value === 'string'
                ) ||
                (release.source.kind === 'notes' &&
                    typeof entry.notePath !== 'string') ||
                (release.source.kind === 'changelog' &&
                    (!Number.isSafeInteger(entry.sectionLine) ||
                        entry.sectionLine < 2))
            ) {
                throw new Error(
                    `Invalid release entry: ${release.version}/${entry.id}`
                );
            }
            ids.add(entry.id);
        }
        if (
            release.source.kind === 'notes' &&
            (!release.entries.length ||
                release.source.digest !==
                    noteFingerprint(archivedNotes(release)))
        ) {
            throw new Error(
                `Release note metadata is stale or empty: ${release.version}`
            );
        }
    }
    return index;
}

export function serializeIndex(index) {
    validateIndex(index);
    return `${JSON.stringify(index, null, 2)}\n`;
}

export function upsertRelease(index, release) {
    const releases = index.releases
        .filter((r) => r.version !== release.version)
        .concat(release);
    releases.sort((a, b) => {
        const av = a.version.split('.').map(Number);
        const bv = b.version.split('.').map(Number);
        return bv[0] - av[0] || bv[1] - av[1] || bv[2] - av[2];
    });
    return validateIndex({ ...index, releases });
}

export function noteFingerprint(notes) {
    const records = notes
        .map((note) => ({
            filename: path.basename(note.sourcePath),
            type: note.type,
            area: note.area,
            body: note.body,
            issues: note.issues,
            highlight: note.highlight,
            screenshot: note.screenshot,
        }))
        .sort((a, b) => a.filename.localeCompare(b.filename, 'en'));
    return digest(JSON.stringify(records));
}

export function releaseFromNotes(
    notes,
    { version, date, links = new Map(), changelogPrepared = true }
) {
    validateReleaseIdentity(version, date);
    return {
        version,
        date,
        tag: `v${version}`,
        source: {
            kind: 'notes',
            digest: noteFingerprint(notes),
            changelogPrepared,
        },
        entries: [...notes]
            .sort((a, b) => a.sourcePath.localeCompare(b.sourcePath, 'en'))
            .map((note) => {
                const link = links.get(note.sourcePath);
                return {
                    id: `note:${path.basename(note.sourcePath)}`,
                    type: note.type,
                    area: note.area,
                    body: note.body,
                    issues: note.issues,
                    pullRequests: link?.pr ? [link.pr] : [],
                    commits: link?.commit ? [link.commit] : [],
                    highlight: note.highlight,
                    screenshot: note.screenshot,
                    notePath: `.changes/${path.basename(note.sourcePath)}`,
                    unavailableFields: [
                        ...(link?.commit ? [] : ['commit']),
                        ...(link?.pr ? [] : ['pullRequest']),
                    ],
                };
            }),
    };
}

/** Restore the full archived batch, including references already rendered in changelog. */
export function archivedNotes(release) {
    return release.entries.map((entry) => ({
        ...entry,
        sourcePath: entry.notePath,
    }));
}

export function archivedLinks(release) {
    return new Map(
        release.entries.map((entry) => [
            entry.notePath,
            {
                pr: entry.pullRequests[0],
                commit: entry.commits[0],
            },
        ])
    );
}

export function assertNotesIndexed(index, notes, version) {
    if (notes.length === 0) return;
    const release = index.releases.find((r) => r.version === version);
    if (release?.source.changelogPrepared === false) {
        throw new Error(
            `Changelog for ${version} is missing or stale: index-only previews cannot authorize --consume. Run release:notes:changelog first.`
        );
    }
    const archived =
        release?.source.kind === 'notes' ? archivedNotes(release) : [];
    if (
        release?.source.kind !== 'notes' ||
        release.source.digest !== noteFingerprint(archived) ||
        !notes.every((note) =>
            archived.some(
                (saved) => noteFingerprint([saved]) === noteFingerprint([note])
            )
        )
    ) {
        throw new Error(
            `Release index for ${version} is missing or stale. Restore the complete note batch and run release:notes:changelog before --consume.`
        );
    }
    return release;
}
