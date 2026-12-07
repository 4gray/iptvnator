import { createHash } from 'node:crypto';

/** Historical summaries retain citations, not downloaded pages or user data. */
export function validateExternalEvidence(release) {
    const sources = release.source.sources;
    if (
        !Array.isArray(sources) ||
        sources.length === 0 ||
        !Array.isArray(release.limitations) ||
        release.limitations.length === 0 ||
        !release.limitations.every((value) => typeof value === 'string') ||
        !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(release.publishedAt ?? '') ||
        Number.isNaN(Date.parse(release.publishedAt)) ||
        release.publishedAt.slice(0, 10) !== release.date
    ) {
        throw new Error(
            `Missing historical publication evidence: ${release.version}`
        );
    }
    const ids = new Set();
    for (const source of sources) {
        const expectedRelease = `https://github.com/4gray/iptvnator/releases/tag/${release.tag}`;
        const validUrl =
            source.kind === 'github-release'
                ? source.url === expectedRelease
                : source.kind === 'website-post' &&
                  /^https:\/\/4gray\.github\.io\/iptvnator\/blog\/[a-z0-9-]+\/$/.test(
                      source.url
                  );
        if (
            typeof source.id !== 'string' ||
            ids.has(source.id) ||
            !validUrl ||
            !/^\d{4}-\d{2}-\d{2}$/.test(source.retrievedOn ?? '')
        ) {
            throw new Error(`Invalid historical source: ${release.version}`);
        }
        ids.add(source.id);
    }
    if (!sources.some((source) => source.kind === 'github-release')) {
        throw new Error(`Missing GitHub release evidence: ${release.version}`);
    }
    const fingerprint = createHash('sha256')
        .update(JSON.stringify(sources))
        .digest('hex');
    if (fingerprint !== release.source.digest)
        throw new Error(
            `Historical source metadata changed: ${release.version}`
        );
    for (const entry of release.entries) {
        if (
            !Array.isArray(entry.evidence) ||
            entry.evidence.length === 0 ||
            !entry.evidence.every(
                (ref) =>
                    ids.has(ref.source) &&
                    typeof ref.section === 'string' &&
                    ref.section.length > 0
            )
        ) {
            throw new Error(
                `Missing historical entry evidence: ${release.version}/${entry.id}`
            );
        }
    }
}
