import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TvBuildInfo } from '@iptvnator/tv/feature';

export function tvBuildIdentity(root = process.cwd()) {
    try {
        const git = (args: string[]) =>
            execFileSync('git', args, {
                cwd: root,
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'ignore'],
            }).trim();
        return {
            revision: git(['rev-parse', 'HEAD']),
            modified: !!git(['status', '--porcelain']),
        };
    } catch {
        return { revision: undefined, modified: false };
    }
}

/**
 * The webOS/Tizen package version: the release's major.minor from appinfo.json and,
 * in place of the patch, the build number (TV_BUILD_NUMBER, else the commit count of
 * HEAD), so every build of these experimental packages installs over the previous one.
 * Both platforms accept only three plain numbers (Tizen: the third at most 65535).
 * Without a full Git history (no Git, a shallow clone) and no TV_BUILD_NUMBER the
 * appinfo.json version is kept, since a partial count would go backwards.
 */
export function tvPackageVersion(root: string, base: string): string {
    const [major, minor] = base.split('.');
    let build = process.env['TV_BUILD_NUMBER']?.trim();
    if (!build) {
        try {
            const git = (args: string[]) =>
                execFileSync('git', args, {
                    cwd: root,
                    encoding: 'utf8',
                    stdio: ['ignore', 'pipe', 'ignore'],
                }).trim();
            if (git(['rev-parse', '--is-shallow-repository']) === 'true')
                return base;
            build = git(['rev-list', '--count', 'HEAD']);
        } catch {
            return base;
        }
    }
    if (!/^(0|[1-9]\d{0,4})$/.test(build) || Number(build) > 65535)
        throw new Error(`TV build number ${build} is not an integer 0..65535`);
    return `${major}.${minor}.${build}`;
}

export function tvBuildInfo(
    root = process.cwd(),
    builtAt = new Date().toISOString()
): TvBuildInfo {
    const read = (path: string) =>
        JSON.parse(readFileSync(resolve(root, path), 'utf8'));
    const app = read('apps/tv/public/appinfo.json');
    const pkg = read('package.json');
    return {
        title: app.title,
        version: tvPackageVersion(root, app.version),
        releaseVersion: pkg.version,
        appId: app.id,
        vendor: app.vendor,
        license: pkg.license,
        projectUrl: pkg.homepage,
        ...tvBuildIdentity(root),
        builtAt,
    };
}

if (
    process.argv[1] &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url) &&
    process.argv[2] === '--cache-key'
)
    console.log(JSON.stringify(tvBuildIdentity()));
