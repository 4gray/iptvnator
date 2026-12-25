import { expect, test } from './fixtures';
import { applyUiTheme, selectUiLanguage } from './ui-consistency.fixture';

const server = 'http://127.0.0.1:49990';
const token = 'synthetic-setup-token';

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

test.beforeEach(async ({ page }) => {
    await page.route('https://**', (route) => route.abort());
    await page.goto('/workspace/settings/server');
    await expect(page.getByTestId('source-server-url')).toBeVisible();
});

test('@settings @ui explains both server options and restores keyboard focus', async ({
    page,
}) => {
    await expect(
        page.getByRole('heading', { name: 'Connection on this device' })
    ).toBeVisible();
    await expect(
        page.getByRole('heading', { name: 'Host a server' })
    ).toHaveCount(0);
    await expect(
        page.getByRole('button', { name: 'Start server' })
    ).toHaveCount(0);

    const help = page.getByRole('button', { name: 'About server sync' });
    await help.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'About server sync' });
    await expect(dialog).toContainText(
        'favorites, viewing progress and history'
    );
    await expect(dialog).toContainText('Sync works without cloud services.');
    await expect(
        dialog.getByRole('link', {
            name: 'How to run a server on this computer',
        })
    ).toHaveAttribute('href', /#run-the-server-from-the-desktop-app$/);
    await expect(
        dialog.getByRole('link', {
            name: 'How to connect to an existing server',
        })
    ).toHaveAttribute('href', /#connect-your-clients$/);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
});

test('@settings @pwa validates the address inline without losing the token', async ({
    page,
}) => {
    const address = page.getByTestId('source-server-url');
    await page.getByTestId('source-server-token').fill(token);
    await address.fill('nas');
    await page.getByTestId('source-server-connect').click();
    await expect(address).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#server .app-field__error')).toContainText('http://');
    await expect(page.getByTestId('source-server-token')).toHaveValue(token);
    await expect(page.getByTestId('source-server-message')).toBeEmpty();
    await expect(page.getByTestId('source-server-help')).toHaveAttribute(
        'href',
        /docker\/README.md#connect-your-clients$/
    );
    await address.fill(server);
    await address.press('Tab');
    await expect(address).toHaveAttribute('aria-invalid', 'false');
});

test('@settings @pwa announces waiting and keeps inputs for retry after failure', async ({
    page,
}) => {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route(`${server}/api/v1/instance`, async (route) => {
        await wait;
        await route.abort('connectionrefused');
    });
    const address = page.getByTestId('source-server-url');
    const secret = page.getByTestId('source-server-token');
    await address.fill(server);
    await secret.fill(token);
    const connect = page.getByTestId('source-server-connect');
    await connect.click();
    await expect(connect).toBeDisabled();
    await expect(connect).toContainText('Connecting');
    await expect(page.getByTestId('source-server-message')).toContainText(
        'Connecting'
    );
    await expect(address).toHaveAttribute('readonly', '');
    await expect(secret).toHaveAttribute('readonly', '');
    release();
    await expect(page.getByTestId('source-server-message')).toContainText(
        'Check the server address'
    );
    await expect(address).toHaveValue(server);
    await expect(secret).toHaveValue(token);
    await expect(connect).toBeEnabled();
    await expect(address).not.toHaveAttribute('readonly', '');
});

test('@settings @pwa reconnects after reload and can forget the server', async ({
    page,
}) => {
    let instanceId = 'setup-fixture';
    const authorizedRequests: string[] = [];
    await page.route(`${server}/api/v1/**`, async (route) => {
        const request = route.request();
        const headers = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers':
                'Authorization, X-IPTVnator-Instance-Id',
        };
        if (request.method() === 'OPTIONS') {
            await route.fulfill({ status: 204, headers });
        } else if (request.url().endsWith('/instance')) {
            await route.fulfill({
                json: {
                    service: 'iptvnator',
                    apiVersion: 1,
                    storage: 'server',
                    instanceId,
                    auth: 'token',
                    capabilities: ['sources-v1'],
                },
                headers,
            });
        } else {
            const authorized =
                request.headers()['authorization'] === `Bearer ${token}`;
            if (authorized) authorizedRequests.push(instanceId);
            await route.fulfill({
                status: authorized ? 200 : 401,
                json: { entries: [] },
                headers: { ...headers, ETag: '"setup"' },
            });
        }
    });
    await page.getByTestId('source-server-url').fill(server);
    const secret = page.getByTestId('source-server-token');
    await secret.fill('wrong-token');
    await page.getByTestId('source-server-connect').click();
    await expect(page.getByTestId('source-server-message')).toContainText(
        'valid access token'
    );
    await expect(secret).toHaveValue('wrong-token');
    await secret.fill(token);
    await page.getByTestId('source-server-connect').click();
    await expect(page.getByTestId('source-server-state')).toHaveText(
        'Connected'
    );
    const row = page.getByTestId('library-server');
    await expect(row).toContainText('Sources · 0');
    await row.getByTestId('library-edit').click();
    await expect(secret).toHaveValue('');
    await expect(page.getByTestId('source-server-url')).toHaveValue(
        server + '/api'
    );
    await expect(
        page.getByText('Saved access token', { exact: false })
    ).toBeVisible();
    await page.evaluate(() =>
        Reflect.set(window, '__connectionSession', 'kept')
    );
    await page.getByTestId('library-name').fill('Study');
    await secret.fill(token);
    await page.getByTestId('source-server-connect').click();
    await expect(row).toContainText('Study');
    await page.getByTestId('source-server-refresh').click();
    expect(
        await page.evaluate(() => Reflect.get(window, '__connectionSession'))
    ).toBe('kept');

    const disconnect = page.getByTestId('source-server-disconnect');
    const reconnect = row.getByTestId('library-select');
    await disconnect.click();
    await expect(reconnect).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('library-local')).toHaveAttribute(
        'aria-current',
        'true'
    );
    await expect(row).toContainText('Study');
    await expect(row).toContainText('Sources · 0');
    instanceId = 'replacement-fixture';
    await reconnect.click();
    await expect(row).toContainText('The server has changed.');
    await expect(row).toContainText('Sources · —');
    await expect(page.getByTestId('library-local')).toHaveAttribute(
        'aria-current',
        'true'
    );
    expect(authorizedRequests).not.toContain(instanceId);
    instanceId = 'setup-fixture';
    await reconnect.click();
    await expect(page.getByTestId('source-server-state')).toHaveText(
        'Connected'
    );

    // A fresh credential can repair an active URL after the host is replaced.
    instanceId = 'replacement-fixture';
    await row.getByTestId('library-edit').click();
    await secret.fill(token);
    await Promise.all([
        page.waitForEvent('load'),
        page.getByTestId('source-server-connect').click(),
    ]);
    await expect(page.getByTestId('source-server-state')).toHaveText(
        'Connected'
    );
    expect(
        await page.evaluate(
            () =>
                JSON.parse(localStorage.getItem('iptvnator:source-server')!)
                    .instanceId
        )
    ).toBe(instanceId);

    await disconnect.click();
    await row.getByTestId('library-remove').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Data on the server will stay intact');
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByTestId('source-server-url')).toBeFocused();
    await page.reload();
    await expect(row).toHaveCount(0);
    await expect(page.getByTestId('source-server-url')).toHaveValue('');
    await page.getByTestId('source-server-url').fill(server);
    await page.getByTestId('source-server-connect').click();
    await expect(page.getByTestId('source-server-message')).toContainText(
        'valid access token'
    );
});

test('@settings @ui server help fits both themes and a narrow translated view', async ({
    page,
}, testInfo) => {
    await page.evaluate(
        ({ apiUrl, token }) => {
            const instanceId = 'saved-settings-fixture';
            localStorage.setItem(
                'iptvnator:source-server-disabled',
                JSON.stringify({ apiUrl, instanceId })
            );
            sessionStorage.setItem(
                `iptvnator:server-token:${JSON.stringify([apiUrl, instanceId])}`,
                token
            );
        },
        { apiUrl: `${server}/api`, token }
    );
    await page.reload();
    await expect(page.getByTestId('library-select')).toBeVisible();
    for (const dark of [true, false]) {
        await applyUiTheme(page, dark);
        await page.screenshot({
            path: testInfo.outputPath(`server-${dark ? 'dark' : 'light'}.png`),
        });
    }
    await selectUiLanguage(page, 'de');
    await page.goto('/workspace/settings/server');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('source-server-help')).toBeVisible();
    await expect(page.getByTestId('library-select')).toBeInViewport();
    await page.getByTestId('library-edit').click();
    await expect(page.getByTestId('source-server-url')).toBeVisible();
    expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(390);
    await page.screenshot({
        path: testInfo.outputPath('server-mobile-de.png'),
    });
});

test('@settings @ui connected activity controls keep clear status, spacing and responsive actions', async ({
    page,
}, testInfo) => {
    await page.route(`${server}/api/v1/**`, async (route) => {
        const headers = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers':
                'Authorization, X-IPTVnator-Instance-Id',
            ETag: '"polish"',
        };
        await route.fulfill({
            status: route.request().method() === 'OPTIONS' ? 204 : 200,
            headers,
            json: route.request().url().endsWith('/instance')
                ? {
                      service: 'iptvnator',
                      apiVersion: 1,
                      storage: 'server',
                      instanceId: 'polish-fixture',
                      auth: 'none',
                      capabilities: ['sources-v1', 'activity-v1'],
                  }
                : { entries: [] },
        });
    });
    await page.getByTestId('source-server-url').fill(server);
    await page.getByTestId('source-server-connect').click();
    await expect(page.getByTestId('source-server-state')).toHaveText(
        'Connected'
    );
    await page.getByTestId('source-server-import').click();
    const emptyPreview = page.getByTestId('source-server-import-preview');
    await expect(page.getByTestId('source-server-import-empty')).toHaveText(
        'There are no sources in your original local library to import.'
    );
    await expect(emptyPreview.locator('ul')).toHaveCount(0);
    await expect(page.getByTestId('source-server-import-confirm')).toHaveCount(
        0
    );
    expect((await emptyPreview.boundingBox())!.height).toBeLessThan(110);
    for (const dark of [true, false]) {
        await applyUiTheme(page, dark);
        await emptyPreview.screenshot({
            path: testInfo.outputPath(
                `import-empty-${dark ? 'dark' : 'light'}.png`
            ),
        });
    }
    await page.getByTestId('source-server-import-close').click();
    await expect(emptyPreview).toHaveCount(0);
    await page
        .getByTestId('activity-sync-enabled')
        .getByRole('checkbox')
        .check();
    await expect(page.getByTestId('activity-sync-state')).toHaveText(
        'Activity is synchronized'
    );
    const connection = await page.locator('#server').boundingBox();
    const activity = await page
        .getByTestId('activity-sync-settings')
        .boundingBox();
    expect(
        activity!.y - (connection!.y + connection!.height)
    ).toBeGreaterThanOrEqual(28);
    await expect(page.locator('#server .sync-status--success')).toBeVisible();
    expect(await page.locator('#server time').getAttribute('datetime')).toMatch(
        /^\d{4}-\d{2}-\d{2}T/
    );
    for (const dark of [true, false]) {
        await applyUiTheme(page, dark);
        await page.screenshot({
            path: testInfo.outputPath(
                `connected-${dark ? 'dark' : 'light'}.png`
            ),
            fullPage: true,
        });
    }
    for (const language of ['de', 'ar'] as const) {
        await selectUiLanguage(page, language);
        await page.goto('/workspace/settings/server');
        await page.setViewportSize({ width: 390, height: 844 });
        await page
            .getByTestId('activity-sync-settings')
            .scrollIntoViewIfNeeded();
        await expect(
            page.getByTestId('activity-import-preview')
        ).toBeInViewport();
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
        ).toBeLessThanOrEqual(390);
        await page.screenshot({
            path: testInfo.outputPath(`connected-mobile-${language}.png`),
            fullPage: true,
        });
    }
});

test('@settings @ui keeps an interrupted disable understandable and retryable', async ({
    page,
}, testInfo) => {
    await page.route(`${server}/api/v1/**`, async (route) => {
        const headers = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers':
                'Authorization, X-IPTVnator-Instance-Id',
            ETag: '"disable-fixture"',
        };
        await route.fulfill({
            status: route.request().method() === 'OPTIONS' ? 204 : 200,
            headers,
            json: route.request().url().endsWith('/instance')
                ? {
                      service: 'iptvnator',
                      apiVersion: 1,
                      storage: 'server',
                      instanceId: 'disable-fixture',
                      auth: 'none',
                      capabilities: ['sources-v1', 'activity-v1'],
                  }
                : { entries: [] },
        });
    });
    await page.addInitScript(() => {
        Reflect.set(window, '__activityDisableBlocked', true);
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (
                key.endsWith(':activity-consent-v1') &&
                JSON.parse(value).enabled === false &&
                Reflect.get(window, '__activityDisableBlocked')
            )
                throw new DOMException(
                    'Synthetic storage failure',
                    'QuotaExceededError'
                );
            set.call(this, key, value);
        };
    });
    await page.reload();
    await page.getByTestId('source-server-url').fill(server);
    await page.getByTestId('source-server-connect').click();
    await expect(page.getByTestId('source-server-state')).toHaveText(
        'Connected'
    );
    const checkbox = page
        .getByTestId('activity-sync-enabled')
        .getByRole('checkbox');
    await checkbox.check();
    await expect(page.getByTestId('activity-sync-state')).toHaveText(
        'Activity is synchronized'
    );
    await checkbox.click();
    await expect(checkbox).toBeChecked();
    const status = page.getByTestId('activity-sync-state');
    await expect(status).toHaveText(
        'Saving activity locally. Synchronization is paused.'
    );
    await expect(page.getByTestId('activity-import-preview')).toBeDisabled();
    await expect(page.getByTestId('activity-sync-refresh')).toBeEnabled();
    for (const dark of [true, false]) {
        await applyUiTheme(page, dark);
        await page.getByTestId('activity-sync-settings').screenshot({
            path: testInfo.outputPath(
                `disable-paused-${dark ? 'dark' : 'light'}.png`
            ),
        });
    }
    for (const language of ['de', 'ar'] as const) {
        await selectUiLanguage(page, language);
        await page.goto('/workspace/settings/server');
        await page.setViewportSize({ width: 390, height: 844 });
        await status.scrollIntoViewIfNeeded();
        await expect(checkbox).toBeChecked();
        await expect(
            page.getByTestId('activity-import-preview')
        ).toBeDisabled();
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
        ).toBeLessThanOrEqual(390);
        await page.screenshot({
            path: testInfo.outputPath(`disable-paused-mobile-${language}.png`),
        });
    }
    await page.evaluate(() =>
        Reflect.set(window, '__activityDisableBlocked', false)
    );
    await page.getByTestId('activity-sync-refresh').click();
    await expect(checkbox).not.toBeChecked();
});

test('@settings @pwa switches two libraries only after a successful check and never imports on selection', async ({
    page,
}, testInfo) => {
    const other = 'http://127.0.0.1:49991';
    const sources = [
        {
            id: 'list',
            title: 'Sample M3U',
            kind: 'm3u-text',
            rawM3u: '#EXTM3U\n#EXTINF:-1,Sample\nhttps://media.test/live',
        },
        {
            id: 'portal',
            title: 'Sample Stalker',
            kind: 'stalker',
            isFullStalkerPortal: false,
            portalUrl: 'https://portal.test',
            macAddress: '00:00:00:00:00:01',
        },
        {
            id: 'panel',
            title: 'Sample Xtream',
            kind: 'xtream',
            serverUrl: 'https://panel.test',
            username: 'sample',
            password: 'synthetic',
        },
    ];
    const writes: string[] = [];
    let offline = false;
    for (const origin of [server, other]) {
        await page.route(origin + '/api/v1/**', async (route) => {
            const request = route.request();
            const headers = {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Headers':
                    'Authorization, X-IPTVnator-Instance-Id, If-None-Match, Content-Type',
                'Access-Control-Expose-Headers': 'ETag',
                ETag: '"fixture"',
            };
            if (request.method() === 'OPTIONS')
                return route.fulfill({ status: 204, headers });
            if (request.method() !== 'GET') writes.push(request.method());
            if (origin === other && offline)
                return route.abort('connectionrefused');
            const json = request.url().endsWith('/instance')
                ? {
                      service: 'iptvnator',
                      apiVersion: 1,
                      storage: 'server',
                      capabilities: ['sources-v1'],
                      instanceId: origin === server ? 'primary' : 'secondary',
                      auth: 'none',
                  }
                : request.url().endsWith('/sources/list')
                  ? sources[0]
                  : {
                        entries:
                            origin === server
                                ? []
                                : sources.map((source) => ({
                                      source,
                                      revision: '"1"',
                                  })),
                    };
            return route.fulfill({ json, headers });
        });
    }
    await page.getByTestId('source-server-url').fill(server);
    await page.getByTestId('library-name').fill('Study');
    await page.getByTestId('source-server-connect').click();
    const rows = page.getByTestId('library-server');
    const first = rows.filter({ hasText: 'Study' });
    const second = rows.filter({ hasText: other });
    await expect(first).toHaveAttribute('aria-current', 'true');
    await page.getByTestId('library-add').click();
    await page.getByTestId('source-server-url').fill(other);
    await page.getByTestId('library-name').fill('  ');
    await page.getByTestId('library-save').click();
    await expect(second).toContainText('Sources · 3');
    await expect(first).toHaveAttribute('aria-current', 'true');
    await expect(second.locator('.library-name')).toHaveText(other + '/api');
    offline = true;
    await second.getByTestId('library-select').click();
    await expect(second).toContainText('Retry connection');
    await expect(second).toContainText('Sources · —');
    await expect(first).toHaveAttribute('aria-current', 'true');
    offline = false;
    await second.getByTestId('library-select').click();
    await expect(second).toHaveAttribute('aria-current', 'true');
    await expect(second).toContainText('Sources · 3');
    await expect(first).toContainText('Sources · 0');
    for (const dark of [true, false]) {
        await applyUiTheme(page, dark);
        await page.locator('[data-setting-id="source-server"]').screenshot({
            path: testInfo.outputPath(
                dark ? 'libraries-dark.png' : 'libraries-light.png'
            ),
        });
    }
    await second.getByTestId('library-remove').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('local library will become active');
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByTestId('library-local')).toHaveAttribute(
        'aria-current',
        'true'
    );
    await expect(rows).toHaveCount(1);
    await expect(first).toBeVisible();
    expect(writes).toEqual([]);
});
