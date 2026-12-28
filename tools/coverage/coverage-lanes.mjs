import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Whole Jest projects, not selected tests: the existing per-project runner
// still discovers every spec and collects the same complete owning-source map.
// Move slower projects to the auxiliary lane, leaving time for the primary's
// unchanged typechecks, hygiene and non-Tier-A gates (master run 52134322883).
const auxiliary = new Set([
    'electron-backend', 'ui-playback', 'portal-xtream-feature',
    'portal-stalker-feature', 'components', 'web', 'web-backend',
    'services', 'portal-shared-ui', 'workspace-settings-feature',
    'portal-xtream-data-access', 'portal-stalker-data-access',
]);

const fail = (message) => { throw new Error(message); };
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const lanes = ['primary', 'auxiliary'];
const pilotLanes = ['primary', 'auxiliary', 'tertiary'];
// Fixed measured whole-project partition for the temporary public runner pilot.
const pilotAssignments = {
    primary: [
        'portal-channel-editor-feature', 'shared-sync', 'shared-tmdb-runtime',
        'shared-epg-store', 'shared-host-health', 'shared-logging',
        'playback-data-access', 'shared-epg', 'ui-breakpoints',
        '@iptvnator/pipes',
    ],
    auxiliary: [
        'ui-playback', 'portal-xtream-feature', 'components',
        'web', 'workspace-shell-feature', 'workspace-runtime-data-access',
        'workspace-settings-feature', 'playback-util', 'ui-state',
        'shared-tmdb', 'shared-server-storage', 'portal-catalog-feature',
        'workspace-release-notes-ui', 'playlist-shared-util', 'shared-epg-parser',
        'workspace-profiles-ui', 'shared-interfaces', 'portal-shared-util',
        'm3u-state',
    ],
    tertiary: [
        'electron-backend', 'web-backend', 'portal-stalker-feature',
        'playlist-shared-ui', 'portal-stalker-data-access', 'services',
        'workspace-shell-util', 'workspace-dashboard-data-access', 'portal-shared-ui',
        'playlist-m3u-feature-player', 'ui-epg', 'portal-downloads-feature',
        'portal-xtream-data-access', 'database', 'portal-shared-data-access',
        'shared-portals', 'ui-motion', 'epg-data-access',
        'ui-dialog', 'm3u-utils', 'workspace-dashboard-feature',
        'workspace-profiles-util', 'playlist-import-feature',
    ],
};

const safePath = (value) => typeof value === 'string' &&
    /^[\w@./-]+$/.test(value) && !value.startsWith('/') &&
    value.split('/').every((part) => part && part !== '.' && part !== '..');

function validatePolicy(policy) {
    const tier = policy.unitCoverage.tierA;
    const all = [...tier, ...policy.unitCoverage.tierB, ...policy.unitCoverage.tierC];
    const roots = all.filter(p => p.root).map(p => p.root);
    if (new Set(tier.map(p => p.name)).size !== tier.length ||
        new Set(roots).size !== roots.length || roots.some(root => !safePath(root)))
        fail('Invalid or duplicate coverage policy project');
    return tier;
}

export function partition(policy, extra = auxiliary) {
    const tier = validatePolicy(policy);
    if ([...extra].some(name => !tier.some(p => p.name === name)))
        fail('Auxiliary project is no longer Tier A; update the lane assignment');
    const result = Object.fromEntries(lanes.map(lane => [lane,
        tier.filter(p => extra.has(p.name) === (lane === 'auxiliary'))]));
    if (lanes.some(lane => !result[lane].length))
        fail('Both unit lanes must own at least one project');
    return result;
}

export function partitionPilot(policy, assignments = pilotAssignments) {
    const tier = validatePolicy(policy);
    if (!same(Object.keys(assignments).sort(), [...pilotLanes].sort()) ||
        Object.values(assignments).some(items => !Array.isArray(items)))
        fail('Missing or unexpected pilot lane assignment');
    const selected = Object.values(assignments).flat();
    if (selected.length !== tier.length || new Set(selected).size !== tier.length ||
        selected.some(name => !tier.some(p => p.name === name)))
        fail('Pilot assignment must own every Tier A project exactly once');
    const result = Object.fromEntries(pilotLanes.map(lane => [lane,
        tier.filter(p => assignments[lane].includes(p.name))]));
    validateSplit(policy, result);
    return result;
}

function validateSplit(policy, split) {
    const tier = validatePolicy(policy);
    const names = Object.keys(split).sort();
    const expectedLanes = same(names, [...pilotLanes].sort()) ? pilotLanes : lanes;
    if (!same(names, [...expectedLanes].sort()))
        fail('Missing or unexpected lane partition');
    const all = Object.values(split).flat();
    if (Object.values(split).some(items => !Array.isArray(items) || !items.length) ||
        all.length !== tier.length || new Set(all.map(p => p.name)).size !== tier.length ||
        all.some(p => !tier.some(expected => same(p, expected))))
        fail('Lane partition must own every exact Tier A project once');
    return expectedLanes;
}

function expectedPaths(policy, lane, run, split) {
    if (!Object.hasOwn(split, lane)) fail('Unknown lane');
    const projects = run ? split[lane] : [];
    return {
        required: projects.flatMap(p => [
            `coverage/${p.root}/coverage-final.json`,
            `coverage/${p.root}/junit.xml`,
        ]).sort(),
        optional: lane === 'primary' ? [
            ...policy.unitCoverage.tierB, ...policy.unitCoverage.tierC,
        ].filter(p => p.root).map(p => `coverage/${p.root}/junit.xml`) : [],
        projects: projects.map(p => p.name),
    };
}
function regularFile(root, relative) {
    if (!safePath(relative)) fail('Unsafe artifact path');
    let current = root;
    for (const part of relative.split('/')) {
        current = path.join(current, part);
        const stat = lstatSync(current);
        if (stat.isSymbolicLink()) fail('Artifact symlink refused');
    }
    if (!lstatSync(current).isFile()) fail('Artifact is not a file');
    return current;
}
function validateReport(file, relative, workspaceRoot) {
    const text = readFileSync(file, 'utf8');
    if (relative.endsWith('/junit.xml')) {
        if (!/<testsuites?\b/.test(text) || /<!DOCTYPE/i.test(text))
            fail('Invalid JUnit report');
        return;
    }
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        Object.keys(data).length === 0) fail('Empty coverage report');
    for (const [name, entry] of Object.entries(data)) {
        const absolute = path.resolve(workspaceRoot, name);
        const relativeName = path.relative(workspaceRoot, absolute);
        if (!relativeName || relativeName === '..' || relativeName.startsWith('..' + path.sep) ||
            path.isAbsolute(relativeName) || !entry || typeof entry.path !== 'string' ||
            path.resolve(workspaceRoot, entry.path) !== absolute)
            fail('Coverage source path is outside the checked-out workspace or mismatched');
    }
}

function copy(root, destination, relative) {
    const file = regularFile(root, relative);
    const target = path.join(destination, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(file, target, { errorOnExist: true, force: false });
}
function tree(root, directory = '') {
    return readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry => {
        const relative = directory ? directory + '/' + entry.name : entry.name;
        if (!safePath(relative) || entry.isSymbolicLink()) fail('Unsafe artifact entry');
        if (entry.isDirectory()) return tree(root, relative);
        if (!entry.isFile()) fail('Unexpected artifact entry');
        return [relative];
    });
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function pack({ policy, lane, run, identity, source, output, split = partition(policy) }) {
    validateSplit(policy, split);
    if (existsSync(output)) fail('Lane artifact already exists');
    const { required, optional, projects } = expectedPaths(policy, lane, run, split);
    const files = [...required, ...optional.filter(file => existsSync(path.join(source, file)))].sort();
    mkdirSync(output, { recursive: true });
    for (const file of files) {
        validateReport(regularFile(source, file), file, process.cwd());
        copy(source, output, file);
    }
    const manifest = {
        ...identity, lane, run, projects,
        files: files.map(file => [file, digest(regularFile(output, file))]),
    };
    writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest) + '\n', { flag: 'wx' });
    const bytes = files.reduce((sum, file) => sum + lstatSync(path.join(output, file)).size, 0);
    console.log(`Packed ${lane}: ${projects.length} Tier A projects, ${files.length} reports, ${bytes} raw bytes`);

}

export function collect({ policy, run, identity, input, output, split = partition(policy) }) {
    const expectedLanes = validateSplit(policy, split);
    if (existsSync(path.join(output, 'coverage'))) fail('Refusing to overwrite coverage');
    const pending = [];
    const seen = new Set();
    if (!same(readdirSync(input).sort(), [...expectedLanes].sort())) fail('Missing or unexpected lane');
    for (const lane of expectedLanes) {
        const directory = path.join(input, lane);
        if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink())
            fail('Invalid lane directory');
        const manifest = JSON.parse(readFileSync(regularFile(directory, 'manifest.json'), 'utf8'));
        const { required, optional, projects } = expectedPaths(policy, lane, run, split);
        if (manifest.head !== identity.head || manifest.runId !== identity.runId ||
            manifest.lane !== lane || manifest.run !== run || !same(manifest.projects, projects) ||
            !Array.isArray(manifest.files)) fail('Lane identity or project partition mismatch');
        const allowed = new Set([...required, ...optional]);
        const files = [];
        for (const entry of manifest.files) {
            if (!Array.isArray(entry) || entry.length !== 2) fail('Invalid manifest file');
            const [file, checksum] = entry;
            if (!allowed.has(file) || seen.has(file) ||
                digest(regularFile(directory, file)) !== checksum)
                fail('Missing, duplicate, unauthorized or corrupted coverage file');
            validateReport(regularFile(directory, file), file, process.cwd());
            seen.add(file);
            files.push(file);
            pending.push([directory, file]);
        }
        if (required.some(file => !files.includes(file)) ||
            !same(tree(directory).sort(), [...files, 'manifest.json'].sort()))
            fail('Incomplete or unexpected lane files');
    }
    // Validate every lane before writing anything into the merge directory.
    for (const [directory, file] of pending) copy(directory, output, file);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [command, lane] = process.argv.slice(2);
    const policy = JSON.parse(readFileSync('tools/coverage/coverage-policy.json', 'utf8'));
    const pilot = process.env.STANDARD_SHARD_PILOT ?? 'false';
    if (!['true', 'false'].includes(pilot)) fail('Invalid coverage pilot scope');
    const split = pilot === 'true' ? partitionPilot(policy) : partition(policy);
    if (command === 'projects' && Object.hasOwn(split, lane)) {
        console.log(split[lane].map(p => p.name).join(','));
    } else {
        const identity = { head: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID };
        if (!/^[a-f0-9]{40}$/.test(identity.head ?? '') || !/^\d+$/.test(identity.runId ?? ''))
            fail('Missing CI run identity');
        if (!['true', 'false'].includes(process.env.RUN_UNIT_COVERAGE)) fail('Missing coverage scope');
        const run = process.env.RUN_UNIT_COVERAGE === 'true';
        if (command === 'pack') pack({ policy, lane, run, identity, source: '.', output: 'ci-coverage-lane', split });
        else if (command === 'collect') collect({ policy, run, identity, input: 'ci-coverage-lanes', output: '.', split });
        else fail('Unknown command');
    }
}
