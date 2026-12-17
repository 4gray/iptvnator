/**
 * TV package version (LG webOS `.ipk` and Samsung Tizen `.wgt`).
 *
 * The TV packages follow the IPTVnator release version: `apps/tv/public/appinfo.json`
 * carries the same `X.Y.Z` as the root `package.json`. Each build then replaces the
 * patch with its build number (`tvPackageVersion` in apps/tv/build-info.ts), and the
 * Tizen packager copies the result into `config.xml`. A release cut sets `package.json.version` and then runs
 * `--apply`; CI runs `--check` so the two cannot drift apart again.
 *
 * Both stores accept only plain numbers here, so the version is checked against the
 * stricter of the two formats:
 * - webOS: `major.minor.revision`, non-negative integers without leading zeros,
 *   at most nine digits each.
 * - Tizen: `x.y.z` with x and y at most 255 and z at most 65535.
 *
 * The Android TV shell takes its `versionName` from `package.json` too (see
 * tv-shell/android/app/build.gradle); its build workflow adds a nightly suffix to
 * builds that are not a release tag.
 *
 * Usage:
 *   node tools/release/tv-version.mjs           # print the TV package version
 *   node tools/release/tv-version.mjs --check   # fail when appinfo.json drifted
 *   node tools/release/tv-version.mjs --apply   # write package.json's version into appinfo.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TV_VERSION_PATTERN = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const APPINFO_VERSION_LINE = /^(\s*"version":\s*")([^"]*)(")/m;

/** Returns why `version` cannot be a webOS and Tizen package version, or null. */
export function tvVersionProblem(version) {
    const match = TV_VERSION_PATTERN.exec(String(version ?? ''));
    if (!match) {
        return `"${version}" is not a plain X.Y.Z version (numbers only, no leading zeros, no suffix)`;
    }
    const [, major, minor, patch] = match.map(Number);
    if (major > 255 || minor > 255 || patch > 65535) {
        return `"${version}" exceeds Tizen's limits (major and minor at most 255, patch at most 65535)`;
    }
    return null;
}

/** Replaces the `version` line of appinfo.json text, formatting intact. */
export function applyTvVersion(appinfoText, version) {
    if (!APPINFO_VERSION_LINE.test(appinfoText)) {
        throw new Error('appinfo.json has no "version" line to replace.');
    }
    return appinfoText.replace(APPINFO_VERSION_LINE, `$1${version}$3`);
}

function main(argv) {
    const mode = argv.find((argument) => argument !== '--') ?? 'print';
    if (!['print', '--check', '--apply'].includes(mode) || argv.length > 1) {
        console.error('Usage: node tools/release/tv-version.mjs [--check | --apply]');
        return 2;
    }

    const packagePath = new URL('../../package.json', import.meta.url);
    const appinfoPath = new URL('../../apps/tv/public/appinfo.json', import.meta.url);
    const version = JSON.parse(readFileSync(packagePath, 'utf8')).version;
    const problem = tvVersionProblem(version);
    if (problem) {
        console.error(`package.json version ${problem}.`);
        return 1;
    }

    const appinfoText = readFileSync(appinfoPath, 'utf8');
    const current = JSON.parse(appinfoText).version;

    if (mode === '--check' && current !== version) {
        console.error(
            `apps/tv/public/appinfo.json version is ${current}, package.json is ${version}. ` +
                'Run: node tools/release/tv-version.mjs --apply'
        );
        return 1;
    }
    if (mode === '--apply' && current !== version) {
        writeFileSync(appinfoPath, applyTvVersion(appinfoText, version));
        console.error(`Set the TV package version to ${version} (was ${current}).`);
    }

    console.log(version);
    return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    process.exitCode = main(process.argv.slice(2));
}
