import { expect, test, type Page } from '@playwright/test';
import { HISTORY_SYNC_CAPABILITY } from '@iptvnator/shared/interfaces/history-sync';
import { tvOrigins } from '../ports';
import { chooseTv, fillTvField, nav, start } from './helpers';
import { savedConsent, simulateWebOs } from './server-profile-sync-fixture';

const serverClient =
    !!process.env['TV_SERVER_CLIENT_VERSION'] ||
    process.env['TV_NIGHTLY_SERVER_CLIENT'] === '1';
const server = tvOrigins.library;
const instance = server + '/v1/instance';
const label = 'Profile synchronization';
const local = { favorites: 'local', progress: 'local', history: 'local' };

test.use({ locale: 'en-US' });

async function openLibrary(page: Page) {
    await expect(page.locator('#tv-boot-splash')).toBeHidden();
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Library & sync' }).click();
    const pane = page.getByRole('region', { name: 'Server library' });
    await expect(pane.getByLabel('Library server URL')).toBeVisible();
    return pane;
}

test('only the server client offers explicit, revocable profile synchronization', async ({
    page,
    request,
}) => {
    const choice = page.getByRole('combobox', { name: label });
    const early = page.locator('[data-focus="library:resume-prefetch"]');
    if (!serverClient) {
        await start(page);
        await openLibrary(page);
        await expect(choice).toHaveCount(0);
        await expect(early).toHaveCount(0);
        return;
    }

    const token = 'tv-library-test';
    const cleared = await request.delete(server + '/v1/playlists', {
        headers: { Authorization: 'Bearer ' + token },
    });
    expect(cleared.ok()).toBeTruthy();
    await simulateWebOs(page);
    await page.goto('/');
    const pane = await openLibrary(page);
    const refresh = pane.locator('[data-focus="library:refresh"]');
    const apply = pane.locator('[data-focus="library:personal-apply"]');
    await fillTvField(pane.getByLabel('Library server URL'), server);
    await fillTvField(
        pane.getByLabel('Library access token (if required)'),
        token
    );
    await expect(choice).toContainText('Keep viewing data on this TV only');
    const [profiles] = await Promise.all([
        page.waitForResponse(server + '/v1/profiles'),
        pane
            .getByRole('button', { name: 'Connect library', exact: true })
            .click(),
    ]);
    expect(profiles.ok()).toBeTruthy();
    await expect(refresh).toBeEnabled();
    await expect(early).toHaveCount(0);
    await expect
        .poll(() => savedConsent(page))
        .toEqual({
            ...local,
            choice: 'unset',
            verified: false,
        });

    // Capture only the consent section, excluding the connection fields.
    await pane
        .getByRole('region', { name: 'Server profile synchronization' })
        .screenshot({
            path: test.info().outputPath('profile-consent.png'),
        });
    await chooseTv(page, label, 'all');
    await page.route(instance, async (route) => {
        const response = await route.fetch();
        const info = await response.json();
        info.capabilities = info.capabilities.filter(
            (capability: string) => capability !== HISTORY_SYNC_CAPABILITY
        );
        await route.fulfill({ response, json: info });
    });
    await apply.click();
    await expect
        .poll(() => savedConsent(page))
        .toEqual({
            ...local,
            choice: 'all',
            verified: false,
        });
    await expect(early).toHaveCount(0);
    await page.unroute(instance);
    await refresh.click();
    await expect
        .poll(() => savedConsent(page))
        .toEqual({
            choice: 'all',
            verified: true,
            favorites: 'shared',
            progress: 'write',
            history: 'write',
        });

    const progress = page.getByRole('combobox', { name: 'Viewing progress' });
    await expect(early).toHaveAttribute('aria-pressed', 'false');
    await early.click();
    await expect(early).toHaveAttribute('aria-pressed', 'true');
    await expect(early).toContainText('Turn startup prefetch off');
    await pane
        .getByRole('region', { name: 'Home startup prefetch' })
        .screenshot({
            path: test.info().outputPath('startup-prefetch.png'),
        });
    // An offline startup must hide the grant until fresh profile policy arrives.
    await page.route(server + '/**', (route) => route.abort('failed'));
    await page.reload();
    await openLibrary(page);
    await expect(progress).toContainText('This TV only');
    await expect(refresh).toBeEnabled();
    await page.unroute(server + '/**');
    const [rechecked] = await Promise.all([
        page.waitForResponse(server + '/v1/profiles'),
        refresh.click(),
    ]);
    expect(rechecked.ok()).toBeTruthy();
    await expect(progress).toContainText('Share with server');
    await expect(early).toHaveAttribute('aria-pressed', 'true');
    const coverKey =
        (process.env['TV_NIGHTLY_SERVER_CLIENT'] === '1'
            ? 'iptvnator-nightly-serverclient:'
            : '') + 'iptvnator:resume-art-ref:v1:0';
    const seedCover = () =>
        page.evaluate(
            (key) => localStorage.setItem(key, 'synthetic'),
            coverKey
        );
    const readCover = () =>
        page.evaluate((key) => localStorage.getItem(key), coverKey);
    await seedCover();
    await early.click();
    await expect(early).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(readCover).toBeNull();
    await early.click();
    await expect(early).toHaveAttribute('aria-pressed', 'true');

    // A profile may opt out of one domain even with a verified device grant.
    await seedCover();
    await chooseTv(page, 'Viewing progress', 'local');
    await expect.poll(readCover).toBeNull();
    await expect
        .poll(() => savedConsent(page))
        .toMatchObject({
            favorites: 'shared',
            progress: 'local',
            history: 'write',
        });

    // Hold a successful manual write-mode check. The library then goes offline
    // during refresh and the user revokes the grant before either call returns.
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route(instance, async (route) => {
        const response = await route.fetch();
        await pending;
        await route.fulfill({ response });
    });
    const revoked = { ...local, choice: 'local', verified: true };
    try {
        await Promise.all([
            page.waitForRequest(instance),
            chooseTv(page, 'Viewing progress', 'write'),
        ]);
        await expect(progress).toBeDisabled();
        await page.route(server + '/**', async (route) => {
            await pending;
            await route.abort('failed');
        });
        await Promise.all([page.waitForRequest(instance), refresh.click()]);
        await expect(refresh).toBeDisabled();
        await chooseTv(page, label, 'local');
        await apply.click();
        await expect.poll(() => savedConsent(page)).toEqual(revoked);
    } finally {
        release();
    }
    await expect(progress).toBeEnabled();
    await expect(early).toHaveCount(0);
    await expect(progress).toContainText('This TV only');
    await expect.poll(() => savedConsent(page)).toEqual(revoked);
    await page.reload();
    await openLibrary(page);
    await expect(choice).toContainText('Keep viewing data on this TV only');
    await expect(progress).toContainText('This TV only');
    await expect.poll(() => savedConsent(page)).toEqual(revoked);
});
