import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { catchError, map, Observable, of, tap } from 'rxjs';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('App update');

const RELEASES_URL = 'https://api.github.com/repos/4gray/iptvnator/releases';

/** How long a fetched version is reused before GitHub is asked again. */
const LATEST_VERSION_TTL_MS = 10 * 60 * 1000;

/**
 * Temporary rollback kill switch: set
 * `localStorage['app-version:latest-release'] = 'off'` to read the version
 * from the full release list on every check, as before. Remove by 0.29.0.
 */
const LATEST_RELEASE_KILL_SWITCH_KEY = 'app-version:latest-release';

const PRERELEASE_KEYWORDS = [
    'beta',
    'alpha',
    'rc',
    'preview',
    'dev',
    'canary',
    'nightly',
] as const;

interface ParsedVersion {
    major: number;
    minor: number;
    patch: number;
    prerelease: boolean;
}

function parseVersion(input: string): ParsedVersion | null {
    const normalized = input.trim().replace(/^v/i, '');
    const match = normalized.match(
        /(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+]?([0-9A-Za-z.-]+))?/
    );

    if (!match) {
        return null;
    }

    return {
        major: Number(match[1] ?? 0),
        minor: Number(match[2] ?? 0),
        patch: Number(match[3] ?? 0),
        prerelease: Boolean(match[4]),
    };
}

function hasPrereleaseKeyword(value: string): boolean {
    const normalized = value.toLowerCase();
    return PRERELEASE_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

function isStableReleaseName(name: string): boolean {
    if (hasPrereleaseKeyword(name)) {
        return false;
    }

    const version = parseVersion(name);
    return version !== null && !version.prerelease;
}

function isLatestReleaseEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(LATEST_RELEASE_KILL_SWITCH_KEY) !==
            'off'
        );
    } catch {
        return true;
    }
}

function compareVersions(a: ParsedVersion, b: ParsedVersion): number {
    if (a.major !== b.major) {
        return a.major - b.major;
    }
    if (a.minor !== b.minor) {
        return a.minor - b.minor;
    }
    return a.patch - b.patch;
}

@Injectable({ providedIn: 'root' })
export class SettingsAppVersionService {
    private readonly http = inject(HttpClient);
    private cachedVersion: { value: string; fetchedAt: number } | null = null;

    /**
     * Returns the version of the released app. Fails when GitHub cannot be
     * reached or its latest release is a pre-release (beta, alpha, rc); only
     * a usable version is cached, so a failure is retried on the next check.
     */
    getAppVersion(): Observable<string> {
        if (!isLatestReleaseEnabled()) {
            return this.getVersionFromReleaseList();
        }

        const cached = this.cachedVersion;
        if (cached && Date.now() - cached.fetchedAt < LATEST_VERSION_TTL_MS) {
            return of(cached.value);
        }

        return this.http
            .get<{ name: string | null; tag_name: string }>(
                `${RELEASES_URL}/latest`
            )
            .pipe(
                map((release) => {
                    const name = release.name || release.tag_name;
                    if (!isStableReleaseName(name)) {
                        throw new Error('The latest release is not stable');
                    }
                    return name;
                }),
                tap((value) => {
                    this.cachedVersion = { value, fetchedAt: Date.now() };
                }),
                catchError((err) => {
                    logger.error(err);
                    throw new Error(err);
                })
            );
    }

    /** The kill switch path: picks the newest stable release from the list. */
    private getVersionFromReleaseList(): Observable<string> {
        return this.http
            .get<{ created_at: string; name: string }[]>(RELEASES_URL)
            .pipe(
                map((response) => {
                    // Filter out pre-release versions (beta, alpha, rc, etc.)
                    const stableReleases = response.filter((release) =>
                        isStableReleaseName(release.name)
                    );

                    // Sort stable releases by creation date
                    const sortedReleases = stableReleases.sort(
                        (a, b) =>
                            new Date(b.created_at).getTime() -
                            new Date(a.created_at).getTime()
                    );

                    return sortedReleases[0];
                }),
                map((response) => response.name),
                catchError((err) => {
                    logger.error(err);
                    throw new Error(err);
                })
            );
    }

    /**
     * Compares current version with latest version
     * @param currentVersion current version of the app
     * @param latestVersion latest stable version from GitHub
     * @returns true if current version is outdated
     */
    isVersionOutdated(currentVersion: string, latestVersion: string): boolean {
        const cleanCurrent = parseVersion(currentVersion);
        const cleanLatest = parseVersion(latestVersion);

        if (!cleanCurrent || !cleanLatest) {
            logger.warn('Invalid version format:', {
                currentVersion,
                latestVersion,
            });
            return false;
        }

        return compareVersions(cleanCurrent, cleanLatest) < 0;
    }
}
