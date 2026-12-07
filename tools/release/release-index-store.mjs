import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    realpathSync,
    renameSync,
    writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
    digest,
    emptyIndex,
    serializeIndex,
    upsertRelease,
    validateIndex,
} from './release-index.mjs';

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const releasePath = (version) => `releases/${version}.json`;

/** A manifest owns its sibling releases directory, even through symlinks. */
export function assertSeparateIndexPath(filename, canonical) {
    if (filename === canonical) return;
    const physical = (directory) => {
        if (existsSync(directory)) return realpathSync.native(directory);
        return path.join(
            physical(path.dirname(directory)),
            path.basename(directory)
        );
    };
    const archive = physical(path.join(path.dirname(canonical), 'releases'));
    const target = physical(filename);
    if (
        target === physical(canonical) ||
        target === archive ||
        target.startsWith(`${archive}${path.sep}`) ||
        physical(path.dirname(filename)) ===
            physical(path.dirname(canonical)) ||
        physical(path.join(path.dirname(filename), 'releases')) === archive
    ) {
        throw new Error(
            'Custom preview indexes must use a separate directory so their release documents cannot overwrite the tracked archive.'
        );
    }
}

export function serializeManifest(index) {
    validateIndex(index);
    return json({
        schemaVersion: 2,
        repository: index.repository,
        historyLimitations: index.historyLimitations,
        releases: index.releases.map((release) => ({
            version: release.version,
            date: release.date,
            tag: release.tag,
            file: releasePath(release.version),
            entryCount: release.entries.length,
            sourceKind: release.source.kind,
            sha256: digest(serializeRelease(release, index.repository)),
        })),
    });
}

export function serializeRelease(
    release,
    repository = emptyIndex().repository
) {
    validateIndex({ ...emptyIndex(), repository, releases: [release] });
    return json({ schemaVersion: 1, repository, ...release });
}

function manifestAt(filename) {
    if (!existsSync(filename)) return null;
    const manifest = JSON.parse(readFileSync(filename, 'utf8'));
    if (manifest.schemaVersion === 1) return validateIndex(manifest);
    if (
        manifest.schemaVersion !== 2 ||
        manifest.repository !== emptyIndex().repository ||
        !Array.isArray(manifest.releases) ||
        !Array.isArray(manifest.historyLimitations)
    ) {
        throw new Error('Invalid release manifest schema or repository');
    }
    const versions = new Set();
    for (const descriptor of manifest.releases) {
        if (
            typeof descriptor.version !== 'string' ||
            !/^\d+\.\d+\.\d+$/.test(descriptor.version) ||
            versions.has(descriptor.version) ||
            descriptor.file !== releasePath(descriptor.version)
        ) {
            throw new Error(
                `Invalid release manifest path or duplicate: ${descriptor.version}`
            );
        }
        versions.add(descriptor.version);
    }
    return manifest;
}

function releaseAt(filename, version, content = readFileSync(filename)) {
    const document = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(content)
    );
    if (
        document.schemaVersion !== 1 ||
        document.repository !== emptyIndex().repository ||
        document.version !== version
    ) {
        throw new Error(`Invalid release document: ${filename}`);
    }
    const release = { ...document };
    delete release.schemaVersion;
    delete release.repository;
    validateIndex({ ...emptyIndex(), releases: [release] });
    return release;
}

/** Strict read for consumers and destructive operations. */
export function readIndex(filename, { allowMissing = false } = {}) {
    const manifest = manifestAt(filename);
    if (!manifest) {
        const directory = path.join(path.dirname(filename), 'releases');
        if (
            existsSync(directory) &&
            readdirSync(directory).some((name) => name.endsWith('.json'))
        ) {
            throw new Error(
                'Release manifest is missing but release documents remain. Run release:index:backfill to rebuild it.'
            );
        }
        if (allowMissing) return emptyIndex();
        throw new Error(`Release manifest is missing: ${filename}`);
    }
    if (manifest.schemaVersion === 1) {
        if (
            readReleaseFiles(filename).releases.length !==
            manifest.releases.length
        ) {
            throw new Error(
                'Legacy manifest has additional split release documents. Run release:index:backfill to recover the interrupted migration.'
            );
        }
        return manifest;
    }
    const listed = new Set(
        manifest.releases.map((descriptor) => path.basename(descriptor.file))
    );
    const directory = path.join(path.dirname(filename), 'releases');
    if (
        existsSync(directory) &&
        readdirSync(directory).some(
            (name) => name.endsWith('.json') && !listed.has(name)
        )
    ) {
        throw new Error(
            'Release files differ from the manifest; run release:index:backfill.'
        );
    }
    const releases = manifest.releases.map((descriptor) => {
        const target = path.join(path.dirname(filename), descriptor.file);
        const content = readFileSync(target);
        const release = releaseAt(target, descriptor.version, content);
        if (
            descriptor.sha256 !== digest(content) ||
            descriptor.date !== release.date ||
            descriptor.tag !== release.tag ||
            descriptor.entryCount !== release.entries.length ||
            descriptor.sourceKind !== release.source.kind
        ) {
            throw new Error(
                `Release manifest is stale or release file changed: ${descriptor.file}`
            );
        }
        return release;
    });
    return validateIndex({
        ...emptyIndex(),
        historyLimitations: manifest.historyLimitations,
        releases,
    });
}

/** Explicit rebuild accepts valid edits/new release files, but never silently drops a missing file. */
export function readReleaseFiles(filename) {
    const manifest = manifestAt(filename);
    for (const descriptor of manifest?.schemaVersion === 2
        ? manifest.releases
        : []) {
        if (!existsSync(path.join(path.dirname(filename), descriptor.file))) {
            throw new Error(`Missing indexed release: ${descriptor.file}`);
        }
    }
    const directory = path.join(path.dirname(filename), 'releases');
    let index =
        manifest?.schemaVersion === 1
            ? {
                  ...manifest,
                  historyLimitations: emptyIndex().historyLimitations,
              }
            : emptyIndex();
    if (!existsSync(directory)) return index;
    for (const name of readdirSync(directory).sort()) {
        if (!name.endsWith('.json')) continue;
        if (!/^\d+\.\d+\.\d+\.json$/.test(name))
            throw new Error(`Invalid release filename: ${name}`);
        const release = releaseAt(
            path.join(directory, name),
            name.slice(0, -5)
        );
        const existing = index.releases.find(
            (record) => record.version === release.version
        );
        if (existing && !isDeepStrictEqual(existing, release)) {
            throw new Error(
                `Conflicting legacy and split release: ${release.version}. Reconcile both records before migration; neither has been overwritten.`
            );
        }
        if (!existing) index = upsertRelease(index, release);
    }
    return index;
}

export function writeAtomic(filename, content) {
    if (
        existsSync(filename) &&
        readFileSync(filename).equals(Buffer.from(content, 'utf8'))
    )
        return;
    const temporary = `${filename}.${process.pid}.tmp`;
    writeFileSync(temporary, content, 'utf8');
    renameSync(temporary, filename);
}

export function writeIndex(filename, index) {
    // Validate the whole batch before writing; publish the manifest last.
    const manifest = serializeManifest(index);
    const documents = index.releases.map((release) => [
        path.join(path.dirname(filename), releasePath(release.version)),
        serializeRelease(release, index.repository),
    ]);
    mkdirSync(path.join(path.dirname(filename), 'releases'), {
        recursive: true,
    });
    for (const [target, content] of documents) writeAtomic(target, content);
    writeAtomic(filename, manifest);
}

export function checkIndexFiles(filename, expected) {
    const actual = readIndex(filename);
    if (
        readFileSync(filename, 'utf8') !== serializeManifest(expected) ||
        serializeIndex(actual) !== serializeIndex(expected)
    ) {
        throw new Error('Release index is stale; run release:index:backfill.');
    }
    // Catch valid, newly added files not yet included in the manifest.
    if (
        serializeIndex(readReleaseFiles(filename)) !== serializeIndex(expected)
    ) {
        throw new Error(
            'Release files differ from the manifest; run release:index:backfill.'
        );
    }
}
