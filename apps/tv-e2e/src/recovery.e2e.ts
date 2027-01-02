import { expect, test, type Page } from '@playwright/test';
import { workspaceRoot } from '@nx/devkit';
import {
    fillTvField,
    addSource,
    backend,
    chooseTv,
    nav,
    start,
    cardAction,
} from './helpers';
test('storage quota failure is visible and does not claim favorite persistence', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.evaluate(() => {
        IDBObjectStore.prototype.put = () => {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
        };
    });
    await page.getByRole('button', { name: 'Add to favorites' }).click();
    await expect(page.getByRole('alert')).toContainText('not saved');
    await expect(
        page.getByRole('button', { name: 'Add to favorites' })
    ).toBeVisible();
    await page.reload();
    await expect(page.locator('.loading')).toBeHidden();
    await nav(page, 'Favorites');
    await expect(page.locator('.poster-card')).toHaveCount(0);
});
test('large catalog loads on scroll with bounded DOM and restores remote focus after detail', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', { username: 'large', password: 'large' });
    await nav(page, 'Movies');
    await expect(page.locator('.poster-card')).toHaveCount(40);
    await page.locator('main').evaluate((e) => {
        e.scrollTop = e.scrollHeight;
    });
    await expect(page.locator('.virtual-collection')).toHaveAttribute(
        'data-loaded',
        '80'
    );
    expect(await page.locator('.poster-card').count()).toBeLessThanOrEqual(60);
    // At seven columns, indices 61 and 62 end the same row.
    const first = page.locator('.poster-card[data-virtual-index="61"]');
    await first.focus();
    const key = await first.getAttribute('data-focus');
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(
        page.locator('.poster-card[data-virtual-index="62"]')
    ).toBeFocused();
    const openedKey = await page
        .locator('.poster-card:focus')
        .getAttribute('data-focus');
    await page.keyboard.press('Enter');
    await expect(page.locator('.detail-hero')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(
        page.locator(`.poster-card[data-focus=${JSON.stringify(openedKey)}]`)
    ).toBeFocused();
    expect(await page.locator('.poster-card').count()).toBeLessThanOrEqual(60);
    expect(await page.locator('button').count()).toBeLessThan(90);
    expect(key).toBeTruthy();
});
test('unavailable backend is recoverable and EPG failures do not gate playback', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await page.route(`${backend}/xtream?**`, async (route) => {
        const action = new URL(route.request().url()).searchParams.get(
            'action'
        );
        if (action === 'get_short_epg') await route.abort();
        else await route.continue();
    });
    await nav(page, 'TV');
    await page.locator('.channel').first().click();
    await expect(page.locator('.preview')).toBeVisible();
    await expect(page.locator('.live-information')).toContainText(
        'Programme information is unavailable'
    );
    await page.route(`${backend}/provider-targets`, (route) => route.abort());
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Appearance', exact: false }).click();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await nav(page, 'Sources');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('button', { name: 'Save and connect' }).click();
    await expect(page.getByRole('alert')).toContainText('request failed');
    await page.unroute(`${backend}/provider-targets`);
    await page.getByRole('button', { name: 'Retry connection' }).click();
    await expect(page.locator('.error')).toBeHidden();
});
test('latest search wins, missing artwork and empty catalogs remain usable', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Search');
    const search = page.getByLabel('Search this source');
    await fillTvField(search, 'star');
    await fillTvField(search, 'zzzz-no-match');
    await expect(page.locator('.poster-card')).toHaveCount(0);
    await expect(page.locator('.empty')).toBeVisible();
    await fillTvField(search, '');
    await expect(page.locator('.poster-card')).toHaveCount(0);
    await expect(page.getByText('Enter a title to search.')).toBeVisible();
    await fillTvField(search, 'star');
    await expect(page.locator('.poster-card').first()).toBeVisible();
    await expect(page.locator('.poster-fallback').first()).toBeVisible();
});
test('confirmed VOD position survives reload and resumes on the same title', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().click();
    await page.getByRole('button', { name: 'Watch now' }).click();
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((v) => (v as HTMLVideoElement).readyState)
        )
        .toBeGreaterThan(1);
    await page.getByLabel('Playback position').fill('8');
    await page.getByRole('button', { name: 'Pause', exact: false }).click();
    await page.screenshot({
        path: `${workspaceRoot}/dist/tv-verification/back-controls-visible.png`,
    });
    await page.keyboard.down('Escape');
    await expect(page.locator('.player-controls')).toHaveClass(/dormant/);
    await expect(page.locator('.native-player.fullscreen')).toBeVisible();
    await page.screenshot({
        path: `${workspaceRoot}/dist/tv-verification/back-controls-hidden.png`,
    });
    await page.keyboard.down('Escape');
    await expect(page.locator('.native-player.fullscreen')).toBeVisible();
    await page.keyboard.up('Escape');
    await page.keyboard.down('Escape');
    await expect(page.locator('.native-player.fullscreen')).toHaveCount(0);
    await expect(page.locator('[data-focus="detail-play"]')).toBeFocused();
    await page.keyboard.down('Escape');
    await expect(page.locator('.detail-hero')).toBeVisible();
    await page.keyboard.up('Escape');
    await page.reload();
    await expect(
        page.getByRole('heading', { name: 'Continue watching' })
    ).toBeVisible();
    await cardAction(page, page.locator('.resume-card').first());
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((v) => (v as HTMLVideoElement).currentTime)
        )
        .toBeGreaterThan(7);
    await page.getByLabel('Playback position').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await expect(page.locator('.player-controls')).toHaveClass(/dormant/);
    await page.keyboard.press('Escape');
    await expect(page.locator('.native-player.fullscreen')).toHaveCount(0);
    await nav(page, 'Settings');
    await page.getByRole('button', { name: 'Test direct access' }).click();
    await expect(page.locator('.probe [role=status]')).toContainText(
        'Direct media HTTP headers are reachable'
    );
});
test('abandoned playback resolution cannot open a player after navigation', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'stalker');
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    await expect(page.locator('.episode').first()).toBeVisible();
    await page.route(`${backend}/stalker?**`, async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') ===
            'create_link'
        ) {
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
        try {
            await route.continue();
        } catch {
            /* Superseded browser request has been aborted. */
        }
    });
    await page.locator('.episode').first().click();
    await nav(page, 'Series');
    await expect(page.locator('.poster-card')).not.toHaveCount(0);
    await expect(page.locator('.fullscreen')).toHaveCount(0);
    await expect(page.locator('video[src], video source')).toHaveCount(0);
});
test('Back cancels a pending playback resolution before it can publish fullscreen', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'stalker');
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    await expect(page.locator('.loading')).toBeHidden();
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
        release = resolve;
    });
    let requested = false;
    let finished: () => void = () => undefined;
    const settled = new Promise<void>((resolve) => {
        finished = resolve;
    });
    await page.route(`${backend}/stalker?**`, async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') !==
            'create_link'
        ) {
            await route.continue();
            return;
        }
        requested = true;
        try {
            const response = await route.fetch();
            await hold;
            await route.fulfill({ response });
        } catch {
            /* Back aborts this request. */
        } finally {
            finished();
        }
    });
    try {
        await page.locator('.episode').first().click();
        await expect.poll(() => requested).toBe(true);
        await page.keyboard.press('Escape');
        release();
        await settled;
        await page.evaluate(
            () =>
                new Promise<void>((resolve) =>
                    requestAnimationFrame(() =>
                        requestAnimationFrame(() => resolve())
                    )
                )
        );
        await expect(page.locator('.poster-card')).not.toHaveCount(0);
        await expect(page.locator('.fullscreen')).toHaveCount(0);
        await expect(page.locator('video[src], video source')).toHaveCount(0);
    } finally {
        release();
    }
});

/** Hold the source connection so a test can press Back while it is pending. */
async function holdSourceConnection(page: Page) {
    let release!: () => void;
    let requested = false;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`${backend}/provider-targets`, async (route) => {
        requested = true;
        await held;
        await route.continue().catch(() => undefined);
    });
    return { release, requested: () => requested };
}

test('Back on Home cancels a pending source connection and offers a retry', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    const connection = await holdSourceConnection(page);
    try {
        await nav(page, 'Sources');
        await page.getByRole('button', { name: 'Edit', exact: true }).click();
        await page.getByRole('button', { name: 'Save and connect' }).click();
        await expect.poll(connection.requested).toBe(true);
        await expect(page.locator('main.loading')).toHaveAttribute(
            'aria-busy',
            'true'
        );
        await expect(page.getByText(/Connecting to your source/i)).toHaveCount(
            0
        );
        await page.keyboard.press('Escape');
        await expect(page.getByRole('alert')).toContainText(
            'Connection cancelled'
        );
        await expect(page.locator('.loading')).toBeHidden();
        await expect(page.locator('[data-focus="nav:home"]')).toHaveAttribute(
            'aria-current',
            'page'
        );
        connection.release();
        await page.unroute(`${backend}/provider-targets`);
        await page.getByRole('button', { name: 'Retry connection' }).click();
        await expect(page.locator('.loading')).toBeHidden();
        await expect(page.getByRole('alert')).toHaveCount(0);
        await nav(page, 'Settings');
        await page.getByRole('tab', { name: /^Diagnostics/ }).click();
        await expect(page.getByRole('tabpanel')).toContainText(
            'Connection cancelled'
        );
    } finally {
        connection.release();
    }
});

for (const control of ['Sources', 'Active source']) {
    test(`Home Back cancels a saved source switched through ${control}`, async ({
        page,
    }) => {
        await start(page);
        await addSource(page, 'xtream');
        await addSource(page, 'm3u');
        await nav(page, 'Sources');
        const connection = await holdSourceConnection(page);
        try {
            if (control === 'Sources')
                await page
                    .locator('.source-row')
                    .getByRole('button', { name: 'TV xtream', exact: true })
                    .click();
            else
                await chooseTv(page, 'Active source', {
                    label: 'TV xtream · XTREAM',
                });
            await expect.poll(connection.requested).toBe(true);
            await expect(
                page.locator('[data-focus="nav:home"]')
            ).toHaveAttribute('aria-current', 'page');
            await page.keyboard.press('Escape');
            await expect(page.getByRole('alert')).toContainText(
                'Connection cancelled'
            );
            await expect(page.locator('.loading')).toBeHidden();
        } finally {
            connection.release();
        }
    });
}

for (const screen of ['Movies', 'Settings']) {
    test(`Back from ${screen} leaves a source that is still starting connected`, async ({
        page,
    }) => {
        await start(page);
        await addSource(page, 'xtream');
        const connection = await holdSourceConnection(page);
        try {
            await page.reload();
            await expect.poll(connection.requested).toBe(true);
            await page
                .getByRole('navigation')
                .getByRole('button', { name: screen })
                .click();
            await page.keyboard.press('Escape');
            await expect(
                page.locator('[data-focus="nav:home"]')
            ).toHaveAttribute('aria-current', 'page');
            await expect(page.locator('main.loading')).toHaveAttribute(
                'aria-busy',
                'true'
            );
            await expect(
                page.getByText(/Connecting to your source/i)
            ).toHaveCount(0);
            connection.release();
            await expect(page.locator('.loading')).toBeHidden();
            await expect(page.getByRole('alert')).toHaveCount(0);
        } finally {
            connection.release();
        }
    });
}

test('Back cancels a pending backend setup and never publishes a late successful connection', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream');
    let requested = false;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    let settled!: () => void;
    const done = new Promise<void>((resolve) => (settled = resolve));
    await page.route(`${backend}/tv/connection/check`, async (route) => {
        requested = true;
        try {
            const response = await route.fetch();
            await hold;
            await route.fulfill({ response });
        } catch {
            // Cancelled browser request.
        } finally {
            settled();
        }
    });
    try {
        await nav(page, 'Sources');
        await page.getByRole('button', { name: 'Check and connect' }).click();
        await expect.poll(() => requested).toBe(true);
        await expect(page.locator('.connection-status')).toContainText(
            'Checking backend'
        );
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-focus="nav:home"]')).toHaveAttribute(
            'aria-current',
            'page'
        );
        release();
        await done;
        await page.unroute(`${backend}/tv/connection/check`);
        await nav(page, 'Sources');
        await expect(page.locator('.connection-status')).toContainText(
            'Connection cancelled'
        );
        await page.getByRole('button', { name: 'Check and connect' }).click();
        await expect(page.locator('.connection-status')).toContainText(
            'Connected'
        );
    } finally {
        release();
    }
});

test('Back during a verified backend save leaves the page without reporting cancellation', async ({
    page,
}) => {
    await start(page);
    await addSource(page, 'xtream', { backend: '' });
    await nav(page, 'Sources');
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.evaluate((address) => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
            const request = put.call(this, value, key);
            if (
                this.name === 'state' &&
                key === 'user' &&
                value?.data?.backend === address
            ) {
                IDBObjectStore.prototype.put = put;
                document.documentElement.dataset.backDuringSave = 'true';
                document.activeElement?.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Escape',
                        bubbles: true,
                        cancelable: true,
                    })
                );
            }
            return request;
        };
    }, backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await expect(page.locator('html')).toHaveAttribute(
        'data-back-during-save',
        'true'
    );
    await expect(page.locator('[data-focus="nav:home"]')).toHaveAttribute(
        'aria-current',
        'page'
    );
    await nav(page, 'Sources');
    await expect(page.locator('.connection-status')).toContainText('Connected');
    await expect(page.getByLabel('IPTVnator backend URL')).toHaveValue(backend);
    await page.reload();
    await nav(page, 'Sources');
    await expect(page.getByLabel('IPTVnator backend URL')).toHaveValue(backend);
    await expect(page.locator('.connection-status')).toContainText('Connected');
});
