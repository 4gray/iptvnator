import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, BrowserType } from '@playwright/test';

/**
 * Launches headless Chromium for the specs that need a real browser.
 *
 * A sandbox can ship a single Chromium build under `PLAYWRIGHT_BROWSERS_PATH`
 * with downloads turned off. When the build this Playwright version pins is
 * not installed, the `chromium` entry of that folder is launched instead, so
 * the spec runs there too. A machine with the pinned build never takes this
 * path.
 */
export async function launchTestChromium(
    chromium: BrowserType
): Promise<Browser> {
    try {
        return await chromium.launch({ headless: true });
    } catch (error) {
        const executablePath = installedChromiumFallback();
        if (!executablePath || !isMissingExecutable(error)) {
            throw error;
        }
        return chromium.launch({ headless: true, executablePath });
    }
}

function isMissingExecutable(error: unknown): boolean {
    return (
        error instanceof Error &&
        error.message.includes("Executable doesn't exist")
    );
}

function installedChromiumFallback(): string | undefined {
    const browsersPath = process.env['PLAYWRIGHT_BROWSERS_PATH'];
    if (!browsersPath) {
        return undefined;
    }
    const executablePath = join(browsersPath, 'chromium');
    return existsSync(executablePath) ? executablePath : undefined;
}
