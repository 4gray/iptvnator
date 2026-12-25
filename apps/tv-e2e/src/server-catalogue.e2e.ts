import { expect, test } from '@playwright/test';
import { backend, chooseTv, fillTvField, nav, start, xtream } from './helpers';
import { tvOrigins } from '../ports';

test('linked Xtream server browsing pages actual indexed titles, cancels searches and rolls back to local browsing', async ({
    page,
    request,
}, testInfo) => {
    const server = tvOrigins.library;
    const headers = { Authorization: 'Bearer tv-library-test' };
    expect(
        (await request.delete(server + '/v1/playlists', { headers })).ok()
    ).toBeTruthy();
    expect(
        (
            await request.put(server + '/v1/playlists/catalogue-source', {
                headers,
                data: {
                    _id: 'catalogue-source',
                    title: 'Synthetic large library',
                    importDate: '',
                    lastUsage: '',
                    autoRefresh: false,
                    count: 0,
                    serverUrl: xtream,
                    username: 'large',
                    password: 'large',
                },
            })
        ).ok()
    ).toBeTruthy();
    await start(page);
    await fillTvField(page.getByLabel('IPTVnator backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    const settings = async () => {
        await nav(page, 'Settings');
        await page.getByRole('tab', { name: 'Library & sync' }).click();
    };
    await settings();
    await fillTvField(page.getByLabel('Library server URL'), server);
    await fillTvField(
        page.getByLabel('Library access token (if required)'),
        'tv-library-test'
    );
    await page
        .getByRole('button', { name: 'Connect library', exact: true })
        .click();
    const pane = page.locator('form').filter({
        has: page.getByRole('heading', { name: 'Search and browsing' }),
    });
    await expect(
        pane.getByRole('combobox', { name: 'Search and browsing' })
    ).toHaveText('Use this TV');
    // Wait for the actual authenticated capability check to complete.
    await expect(
        pane.getByText('Use my server requires a compatible Xtream source')
    ).toHaveCount(0);
    await chooseTv(page, 'Search and browsing', 'server');
    await pane.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(pane.getByRole('status')).toHaveText('Saved.');
    await pane.scrollIntoViewIfNeeded();
    await page.screenshot({
        path: testInfo.outputPath('server-browsing-setting.png'),
    });

    const catalogue: URL[] = [];
    const localLists: URL[] = [];
    page.on('request', (req) => {
        const url = new URL(req.url());
        if (url.pathname.endsWith('/catalog')) catalogue.push(url);
        if (
            url.pathname.endsWith('/xtream') &&
            ['get_vod_streams', 'get_series', 'get_live_streams'].includes(
                url.searchParams.get('action') ?? ''
            )
        )
            localLists.push(url);
    });
    // All three indexes are cold here. The authenticated backend allows only
    // two simultaneous builds, so Home must queue the third kind.
    let active = 0;
    let peak = 0;
    const homeRoute = '**/catalog?**';
    await page.route(homeRoute, async (route) => {
        peak = Math.max(peak, ++active);
        try {
            const result = await route.fetch();
            await new Promise((resolve) => setTimeout(resolve, 30));
            await route.fulfill({ response: result });
        } finally {
            active--;
        }
    });
    const cold = ['movie', 'series', 'live'].map((kind) =>
        page.waitForResponse(
            (r) =>
                r.url().includes('/catalog?') &&
                new URL(r.url()).searchParams.get('kind') === kind
        )
    );
    await nav(page, 'Home');
    for (const result of await Promise.all(cold)) {
        expect(result.ok()).toBe(true);
        const body = await result.json();
        expect(body.items).toHaveLength(40);
        const query = new URL(result.url()).searchParams;
        if (query.get('kind') === 'live') {
            expect(query.get('sort')).toBe('provider');
            const local = await request.get(
                xtream +
                    '/player_api.php?username=large&password=large&action=get_live_streams'
            );
            expect(local.ok()).toBe(true);
            expect(
                body.items.map((row: { stream_id: number }) => row.stream_id)
            ).toEqual(
                (await local.json())
                    .slice(0, 40)
                    .map((row: { stream_id: number }) => row.stream_id)
            );
        }
    }
    expect(peak).toBe(2);
    expect(localLists).toEqual([]);
    await page.unroute(homeRoute);

    // Live search stays within the selected category and uses server-filtered
    // pages, never downloads the provider's whole channel list.
    await nav(page, 'TV');
    const search = page.getByRole('searchbox', { name: 'Search channels' });
    await expect(page.locator('.channel strong').first()).toBeVisible();
    const channelTitle = await page
        .locator('.channel strong')
        .first()
        .innerText();
    const searched = page.waitForResponse((r) => {
        const q = new URL(r.url()).searchParams;
        return (
            r.url().includes('/catalog?') &&
            q.get('kind') === 'live' &&
            q.get('q') === channelTitle &&
            r.ok()
        );
    });
    await fillTvField(search, channelTitle);
    const liveResult = await (await searched).json();
    expect(liveResult.items.length).toBeGreaterThan(0);
    await expect(page.locator('.channel strong').first()).toHaveText(
        channelTitle
    );
    await expect(search).toBeFocused();
    const noMatch = page.waitForResponse((r) => {
        const q = new URL(r.url()).searchParams;
        return (
            r.url().includes('/catalog?') &&
            q.get('kind') === 'live' &&
            q.get('q') === 'synthetic-no-match-xyz' &&
            r.ok()
        );
    });
    await search.fill('synthetic-no-match-xyz');
    expect((await (await noMatch).json()).items).toHaveLength(0);
    await expect(page.getByText('No matching channels.')).toBeVisible();
    await search.fill('');
    await expect(page.locator('.channel strong').first()).toBeVisible();
    expect(localLists).toEqual([]);

    const response = page.waitForResponse(
        (r) =>
            r.url().includes('/catalog?') &&
            r.url().includes('kind=movie') &&
            r.ok()
    );
    await nav(page, 'Movies');
    const initialPage = await (await response).json();
    expect(initialPage.items.length).toBe(40);
    await expect(page.locator('.poster-card').first()).toBeVisible();
    await page.locator('[data-virtual-index="39"]').focus();
    await page.keyboard.press('ArrowDown');
    await expect
        .poll(() => catalogue.some((u) => u.searchParams.get('page') === '1'))
        .toBe(true);
    expect(catalogue.every((u) => u.searchParams.get('limit') === '40')).toBe(
        true
    );
    expect(localLists).toEqual([]);
    await expect(page.locator('.virtual-collection')).toHaveAttribute(
        'data-loaded',
        '80'
    );
    const refreshed = page.waitForResponse(
        (r) =>
            r.url().includes('/catalog?') &&
            new URL(r.url()).searchParams.get('refresh') === '1'
    );
    const reloaded = page.waitForResponse((r) => {
        const query = new URL(r.url()).searchParams;
        return (
            r.url().includes('/catalog?') &&
            query.get('kind') === 'movie' &&
            query.get('page') === '0' &&
            !query.has('refresh')
        );
    });
    await page.getByRole('button', { name: 'Update now', exact: true }).click();
    const newPage = await (await refreshed).json();
    expect(newPage.revision).not.toBe(initialPage.revision);
    const currentPage = await (await reloaded).json();
    expect(currentPage.revision).toBe(newPage.revision);
    await expect(
        page.getByRole('button', { name: 'Update now', exact: true })
    ).not.toHaveAttribute('aria-busy', 'true');
    expect(
        catalogue.filter((url) => url.searchParams.has('refresh'))
    ).toHaveLength(1);

    let release!: () => void;
    let issued!: () => void;
    const held = new Promise<void>((r) => {
        release = r;
    });
    const began = new Promise<void>((r) => {
        issued = r;
    });
    await page.route('**/catalog?**', async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('q') ===
            'synthetic-held-query'
        ) {
            const response = await route.fetch();
            issued();
            await held;
            await route.fulfill({ response }).catch(() => undefined);
        } else await route.continue();
    });
    try {
        const search = page.getByLabel('Search this source');
        const first = page.locator('.poster-card').first();
        const previousTitle = await first.locator('strong').innerText();
        const original = await first.elementHandle();
        const initialBox = await first.boundingBox();
        const beforeQuery = catalogue.length;
        await fillTvField(search, 'synthetic-held-query');
        await expect(first.locator('strong')).toHaveText(previousTitle);
        await expect(search).toHaveAttribute('aria-busy', 'true');
        await expect(
            page.getByText('Searching...', { exact: true })
        ).toBeVisible();
        expect(
            await original!.evaluate(
                (node) => node === document.querySelector('.poster-card')
            )
        ).toBe(true);
        expect(await first.boundingBox()).toEqual(initialBox);
        await began;
        await expect(first.locator('strong')).toHaveText(previousTitle);
        await expect(search).toBeFocused();
        expect(
            catalogue
                .slice(beforeQuery)
                .filter(
                    (u) => u.searchParams.get('q') === 'synthetic-held-query'
                )
        ).toHaveLength(1);
        await fillTvField(search, 'none-of-these-titles-exist');
        await expect(page.locator('.poster-card')).toHaveCount(0);
        await expect(
            page.getByText('No titles in this category', { exact: false })
        ).toBeVisible();
        release();
        await expect(page.locator('.poster-card')).toHaveCount(0);
        await nav(page, 'Series');
        await expect(page.locator('.poster-card').first()).toBeVisible();
        expect(localLists).toEqual([]);
    } finally {
        release();
    }
    await settings();
    await chooseTv(page, 'Search and browsing', 'tv');
    await pane.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(pane.getByRole('status')).toHaveText('Saved.');
    await nav(page, 'Movies');
    await expect(page.locator('.poster-card').first()).toBeVisible();
    await expect
        .poll(() =>
            localLists.some(
                (u) => u.searchParams.get('action') === 'get_vod_streams'
            )
        )
        .toBe(true);
    await settings();
    await chooseTv(page, 'Search and browsing', 'server');
    await pane.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(pane.getByRole('status')).toHaveText('Saved.');
    await page.getByRole('button', { name: 'Disconnect library' }).click();
    await expect(
        page.getByText('Disconnected. Sources remain on this TV.')
    ).toBeVisible();
    const beforeDetach = catalogue.length;
    await nav(page, 'Movies');
    await expect(page.locator('.poster-card').first()).toBeVisible();
    expect(catalogue.length).toBe(beforeDetach);
});
