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

/** Reject incompatible build-channel choices before changing the manifest. */
function validatePackageMode(
    nightly?: string,
    serverClient?: string,
    nightlyServerClient?: string
): void {
    if (nightly && serverClient) throw new Error('Choose one TV package mode');
    if (
        nightlyServerClient &&
        (nightlyServerClient !== '1' || !nightly || serverClient)
    )
        throw new Error(
            'TV_NIGHTLY_SERVER_CLIENT requires TV_NIGHTLY_VERSION=... and flag 1'
        );
}

export function tvPackageInfo(
    root = process.cwd(),
    nightly = process.env.TV_NIGHTLY_VERSION,
    serverClient = process.env.TV_SERVER_CLIENT_VERSION,
    nightlyServerClient = process.env.TV_NIGHTLY_SERVER_CLIENT
) {
    const read = (path: string) =>
        JSON.parse(readFileSync(resolve(root, path), 'utf8'));
    const app = read('apps/tv/public/appinfo.json');
    const pkg = read('package.json');
    app.version = pkg.version;
    validatePackageMode(nightly, serverClient, nightlyServerClient);
    if (serverClient) {
        if (!/^\d{1,3}\.\d{1,3}\.[1-9]\d{0,8}$/.test(serverClient))
            throw new Error('Invalid TV_SERVER_CLIENT_VERSION');
        app.id = 'com.iptvnator.tv.serverclient';
        app.title += ' Server Client';
        app.version = serverClient;
        app.requiredACG = [...(app.requiredACG || []), 'database.operation'];
    }
    if (nightly) {
        // webOS requires three integers. The workflow run number increases
        // even when multiple builds share the same release and commit date.
        const match = /^(\d+)\.(\d+)\.\d+-nightly\.\d{8}\.([1-9]\d{0,8})$/.exec(
            nightly
        );
        if (!match) throw new Error('Invalid TV_NIGHTLY_VERSION');
        app.id = nightlyServerClient
            ? 'com.iptvnator.tv.nightly.serverclient'
            : 'com.iptvnator.tv.nightly';
        app.title += nightlyServerClient
            ? ' Nightly Server Client'
            : ' Nightly';
        if (nightlyServerClient)
            app.requiredACG = [
                ...(app.requiredACG || []),
                'database.operation',
            ];
        app.version = [match[1], match[2], match[3]].join('.');
    }
    return { app, pkg, releaseVersion: serverClient || nightly || pkg.version };
}

export function tvBuildInfo(
    root = process.cwd(),
    builtAt = new Date().toISOString(),
    nightly = process.env.TV_NIGHTLY_VERSION,
    serverClient = process.env.TV_SERVER_CLIENT_VERSION,
    nightlyServerClient = process.env.TV_NIGHTLY_SERVER_CLIENT
): TvBuildInfo {
    const { app, pkg, releaseVersion } = tvPackageInfo(
        root,
        nightly,
        serverClient,
        nightlyServerClient
    );
    return {
        title: app.title,
        version: app.version,
        releaseVersion,
        appId: app.id,
        ...(serverClient || nightlyServerClient ? { serverClient: true } : {}),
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
