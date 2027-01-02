import { tvOrigins, tvPorts } from '../ports';
import { expect, Page, Locator } from '@playwright/test';
import { resolve } from 'node:path';
import { workspaceRoot } from '@nx/devkit';
export const backend = tvOrigins.backend;
export const xtream = tvOrigins.xtream;
export const stalker = tvOrigins.stalker;

export async function fillTvField(field: Locator, value: string) {
    await field.click();
    await field.fill(value);
}

export async function backFromPlayback(
    page: Page,
    pressBack = () => page.keyboard.press('Escape')
) {
    const player = page.locator('.native-player.fullscreen');
    await expect(player).toBeVisible();
    // Up next, visible controls, and then the player each own a separate Back.
    for (let step = 0; step < 3 && (await player.isVisible()); step++) {
        await pressBack();
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() => resolve())
                )
        );
    }
    await expect(player).toHaveCount(0);
}

export async function disableUpNextAndAutoplay(page: Page) {
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Playback' }).click();
    await page.getByLabel('Autoplay next episode').uncheck();
    await page.getByLabel('"Up next" card').uncheck();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Settings saved')).toBeVisible();
}

export async function cardAction(
    page: Page,
    card: Locator,
    name: string | RegExp = /^(Resume|Watch again|Watch now|Watch live)$/
) {
    await card.click();
    await page
        .getByRole('dialog')
        .getByRole('button', { name, exact: true })
        .click();
}
/** Runs a rare viewing action from a detail page's ⋯ or episode options. */
export async function moreAction(
    page: Page,
    name: string,
    opener = '[data-focus="detail-more"]'
) {
    await page.locator(opener).click();
    await page
        .getByRole('dialog')
        .getByRole('button', { name, exact: true })
        .click();
}
export async function start(page: Page) {
    await page.route('**/*', async (route) => {
        const url = route.request().url();
        if (url.includes('/tv-test-media.webm')) {
            await route.fulfill({
                path: resolve(
                    workspaceRoot,
                    'apps/web-e2e/src/fixtures/playback/episode.webm'
                ),
                contentType: 'video/webm',
            });
            return;
        }
        if (
            /\/(live|movie|series)\/[^/]+\/[^/]+\//.test(url) ||
            url.includes('example.channels') ||
            (url.includes('/stream/') && !url.includes('/stalker?'))
        ) {
            await route.fulfill({
                status: 302,
                headers: {
                    Location: `${xtream}/tv-test-media.webm`,
                    'Access-Control-Allow-Origin': '*',
                },
            });
            return;
        }
        if (
            /^https?:\/\//.test(url) &&
            !(
                new URL(url).protocol === 'http:' &&
                ['localhost', '127.0.0.1'].includes(new URL(url).hostname) &&
                Object.values(tvPorts).includes(Number(new URL(url).port))
            )
        ) {
            await route.abort();
            return;
        }
        await route.continue();
    });
    await page.goto('/');
    await expect(
        page.getByRole('heading', { name: 'Sources', exact: true })
    ).toBeVisible();
    // The view can be mounted before the remote is handed to it.
    await expect(page.locator('#tv-boot-splash')).toBeHidden();
}
export async function addSource(
    page: Page,
    type: 'xtream' | 'stalker' | 'm3u',
    options: {
        name?: string;
        url?: string;
        username?: string;
        password?: string;
        mac?: string;
        /** Home server address; empty saves the source for direct/device requests. */
        backend?: string;
        /** False when the provider is expected to refuse the account. */
        connects?: boolean;
    } = {}
) {
    await page
        .getByRole('navigation')
        .getByRole('button', { name: 'Sources' })
        .click();
    await page
        .getByRole('button', { name: type.toUpperCase(), exact: true })
        .click();
    await fillTvField(
        page.getByLabel('IPTVnator backend URL'),
        options.backend ?? backend
    );
    await fillTvField(
        page.getByLabel('Name', { exact: true }),
        options.name ?? `TV ${type}`
    );
    await fillTvField(
        page.getByLabel(type === 'm3u' ? 'Playlist URL' : 'Provider URL'),
        options.url ??
            (type === 'stalker'
                ? `${stalker}/server/load.php`
                : type === 'm3u'
                  ? `${xtream}/playlist.m3u`
                  : xtream)
    );
    if (type !== 'm3u') {
        await fillTvField(
            page.getByLabel(/^Username/),
            options.username ?? (type === 'xtream' ? 'user1' : '')
        );
        await fillTvField(
            page.getByLabel('Password', { exact: true }),
            options.password ?? (type === 'xtream' ? 'pass1' : '')
        );
    }
    if (type === 'stalker')
        await fillTvField(
            page.getByLabel('MAC address'),
            options.mac ?? '00:1a:79:00:00:03'
        );
    await page.getByRole('button', { name: 'Save and connect' }).click();
    await expect(page.locator('.source-form')).toHaveCount(0);
    await expect(page.locator('.loading')).toBeHidden({ timeout: 25000 });
    if (options.connects !== false)
        await expect(page.locator('.error')).toBeHidden();
}
/** Deletes the lists the TV stored, so the next load downloads them again. */
export async function forgetStoredLists(page: Page) {
    await page.evaluate(async () => {
        // The index naming the saved lists, and each list's own database.
        const names = (await indexedDB.databases())
            .map((database) => database.name ?? '')
            .filter(
                (name) =>
                    name === 'iptvnator-tv-lists' ||
                    name.startsWith('iptvnator-tv-list-')
            );
        for (const name of names)
            await new Promise<void>((resolve, reject) => {
                const request = indexedDB.deleteDatabase(name);
                request.onsuccess = () => resolve();
                request.onerror = () => reject(request.error);
            });
    });
}
export async function nav(page: Page, label: string, openAllChannels = true) {
    await page
        .getByRole('navigation')
        .getByRole('button', { name: label, exact: true })
        .click();
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve())
                )
            )
    );
    await expect(page.locator('.loading')).toBeHidden();
    if (label === 'TV' && openAllChannels) {
        await page.locator('[data-focus="live-category:"]').click();
        await expect(page.locator('.channel').first()).toBeFocused();
    }
}

/** Exercise the TV picker instead of bypassing it with selectOption. */
export async function chooseTv(
    page: Page,
    label: string,
    value: string | { label: string }
) {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: label, exact: true });
    if (typeof value === 'object') {
        await dialog
            .getByRole('option', { name: value.label, exact: true })
            .click();
    } else {
        const options = dialog.getByRole('option');
        let matched = false;
        for (const option of await options.all()) {
            if ((await option.getAttribute('data-value')) === value) {
                await option.click();
                matched = true;
                break;
            }
        }
        expect(matched, `TV option exists in ${label}`).toBe(true);
    }
    await expect(dialog).toBeHidden();
}
