import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { isLocalToolingChange, readMergeFile } from './local-tooling-scope.mjs';

// PR packaging (six installers and a rolling draft) runs only on request:
// the maintainer adds this label. Master pushes build the nightly anyway.
const PACKAGING_LABEL = 'package-build';

function readLabels(argv) {
    const labelsPath = argv[argv.indexOf('--labels-file') + 1];
    if (!argv.includes('--labels-file') || !labelsPath) return [];
    if (!existsSync(labelsPath)) return [];
    const parsed = JSON.parse(readFileSync(labelsPath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
}

// Only decides whether the summary recommends the label: known
// application-only inputs do not, new build inputs do.
function needsPackaging(file) {
    if (/[\r\n]/.test(file)) return true;
    if (isLocalToolingChange(file, readMergeFile)) return false;
    if (
        /\.md$/.test(file) ||
        /^(docs|\.plans|\.changes|\.agents|\.codex|\.claude)\//.test(file)
    )
        return false;
    if (/(^|\/)(package\.json|project\.json|tsconfig[^/]*\.json)$/.test(file))
        return true;
    if (
        /^apps\/(website|tv|tv-e2e|tv-setup|web-e2e|electron-backend-e2e|stalker-mock-server|xtream-mock-server)\//.test(
            file
        )
    )
        return false;
    if (
        /^apps\/electron-backend\//.test(file) ||
        /^libs\/shared\/database\//.test(file) ||
        /(^|[/._-])(electron|native|embedded-mpv)([/._-]|$)/.test(file)
    )
        return true;
    return !(
        /^apps\/(web|web-backend|remote-control-web)\/src\//.test(file) ||
        /^libs\/.*\/src\//.test(file)
    );
}

const packaging = readLabels(process.argv.slice(2)).includes(PACKAGING_LABEL);
// Without a comparison the cheap website check runs unless packaging covers it.
let checkWebsite = !packaging;
let recommended = true;
try {
    const files = execFileSync(
        'git',
        [
            'diff',
            '--name-only',
            '-z',
            '--no-renames',
            '--ignore-submodules=none',
            'HEAD^1',
            'HEAD',
            '--',
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    )
        .split('\0')
        .filter(Boolean);
    recommended = files.some(needsPackaging);
    checkWebsite =
        !packaging && files.some((file) => file.startsWith('apps/website/'));
} catch {
    console.warn('::warning::Could not compare the PR merge tree.');
}
if (!packaging && recommended) {
    console.log(
        `::notice::Packaging inputs changed. Add the \`${PACKAGING_LABEL}\` label and re-run to build installers for this PR.`
    );
}
appendFileSync(
    process.env.GITHUB_OUTPUT,
    `check-website=${checkWebsite}\npackaging=${packaging}\n`
);
appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `Electron packaging: **${packaging ? `selected by the \`${PACKAGING_LABEL}\` label` : 'skipped'}**. ` +
        (!packaging && recommended
            ? `Packaging inputs changed: add the \`${PACKAGING_LABEL}\` label to build installers. `
            : '') +
        'Manual builds remain available through build-and-make.yaml.\n'
);
