import { test, expect, type Page } from '@playwright/test';
import {
    initialData,
    type UserData,
    type TvAccessSession,
} from '@iptvnator/tv/util';
import { start, xtream } from './helpers';

const origin = 'https://synthetic.example.test';
const backend = origin + '/api';
const endpoint = origin + '/oauth/token';
const instanceId = 'synthetic-existing-server';
const device = 'd'.repeat(43);
const database = 'iptvnator-tv-user-data';
const initialAccess = (): TvAccessSession => ({
    origin,
    instanceId,
    deviceKey: device,
    provider: endpoint,
    clientId: 'old-local-client',
    accessToken: 'old-synthetic-access',
    refreshToken: 'old-synthetic-refresh',
    expiresAt: Date.now() - 60000,
});

async function store(page: Page, data?: UserData) {
    return page.evaluate(
        ({ database, data }) =>
            new Promise<UserData>((resolve, reject) => {
                const request = indexedDB.open(database, 1);
                request.onerror = () => reject(request.error);
                request.onupgradeneeded = () =>
                    request.result.createObjectStore('state');
                request.onsuccess = () => {
                    const db = request.result,
                        tx = db.transaction(
                            'state',
                            data ? 'readwrite' : 'readonly'
                        );
                    const store = tx.objectStore('state');
                    if (data) store.put({ version: 1, data }, 'user');
                    const read = store.get('user');
                    tx.oncomplete = () => {
                        resolve(read.result.data);
                        db.close();
                    };
                    tx.onerror = () => reject(tx.error);
                };
            }),
        { database, data }
    );
}

test('protected startup explicitly restores expired same-device sign-in and unlock policy stays enforced', async ({
    page,
}) => {
    await restoreSignIn(page, true);
});

test('expired sign-in offers recovery before mounting a profile even without a saved PIN hint', async ({
    page,
}) => {
    await restoreSignIn(page, false);
});

async function restoreSignIn(page: Page, rememberedPin: boolean) {
    await start(page);
    const access = initialAccess();
    const source = {
        id: 'synthetic-source',
        name: 'Synthetic',
        provider: 'xtream' as const,
        url: xtream,
        username: 'user',
        password: 'pass',
    };
    const item = {
        id: 'saved-synthetic',
        sourceId: source.id,
        providerId: '1',
        kind: 'movie' as const,
        title: 'Synthetic Film',
        raw: {},
    };
    const saved = {
        ...initialData(),
        library: {
            url: backend,
            instanceId,
            token: '',
            lastSync: 0,
            originals: {},
            access,
        },
        sources: [source],
        activeId: source.id,
        favorites: [item],
        history: [{ item, seconds: 3, duration: 10, updated: 123 }],
    };
    await store(page, saved);
    if (rememberedPin)
        await page.evaluate(
            ({ backend, instanceId }) =>
                localStorage.setItem(
                    JSON.stringify([
                        'tv-default-pin-required',
                        backend,
                        instanceId,
                    ]),
                    '1'
                ),
            { backend, instanceId }
        );
    let starts = 0,
        refusals = 0,
        checks = 0,
        profiles = 0;
    let approved = false;
    const json = (value: unknown) => ({
        status: 200,
        json: value,
        headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        },
    });
    await page.route(
        (url) => url.origin === origin,
        async (route) => {
            const req = route.request(),
                url = new URL(req.url()),
                path = url.pathname,
                headers = req.headers();
            if (req.method() === 'OPTIONS')
                return route.fulfill({
                    status: 204,
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Headers': '*',
                        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
                    },
                });
            if (req.url() === endpoint) {
                const form = new URLSearchParams(req.postData() || '');
                if (form.get('grant_type') === 'refresh_token') {
                    refusals++;
                    return route.fulfill({
                        ...json({
                            error: 'invalid_grant',
                            error_description: 'synthetic-private-marker',
                        }),
                        status: 400,
                    });
                }
                expect(form.get('grant_type')).toBe('authorization_code');
                expect(form.get('client_id')).toBe('new-local-client');
                return route.fulfill(
                    json({
                        access_token: 'new-synthetic-access',
                        refresh_token: 'new-synthetic-refresh',
                        expires_in: 900,
                    })
                );
            }
            if (path === '/.well-known/oauth-authorization-server')
                return route.fulfill(
                    json({
                        issuer: origin,
                        authorization_endpoint: origin + '/oauth/authorize',
                        token_endpoint: endpoint,
                    })
                );
            if (path.endsWith('/tv-oauth/start')) {
                starts++;
                return route.fulfill(
                    json({
                        state: 's'.repeat(43),
                        proof: 'p'.repeat(43),
                        expiresAt: Date.now() + 120000,
                        clientId: 'new-local-client',
                        redirectUri: 'org.tvshell.iptvnator://oauth/callback',
                    })
                );
            }
            if (path.endsWith('/tv-oauth/claim'))
                return route.fulfill(
                    json(
                        approved
                            ? {
                                  status: 'authorized',
                                  code: 'synthetic-code',
                                  inviteId: 'i'.repeat(43),
                              }
                            : { status: 'pending' }
                    )
                );
            if (path.endsWith('/device-pairing/cloudflare')) {
                checks++;
                expect(headers.authorization).toBe(
                    'Bearer new-synthetic-access'
                );
                expect(headers['x-iptvnator-device-key']).toBe(device);
                expect(req.postDataJSON()).toEqual({
                    inviteId: '',
                    name: 'IPTVnator TV',
                });
                return route.fulfill({
                    status: 204,
                    headers: { 'Access-Control-Allow-Origin': '*' },
                });
            }
            if (path === '/api/v1/instance') {
                expect(headers.authorization).toBe(
                    'Bearer new-synthetic-access'
                );
                return route.fulfill(
                    json({
                        service: 'iptvnator',
                        apiVersion: 1,
                        storage: 'server',
                        auth: 'token',
                        instanceId,
                        capabilities: ['profiles-v1'],
                    })
                );
            }
            if (path === '/api/v1/profiles') {
                profiles++;
                expect(headers.authorization).toBe(
                    'Bearer new-synthetic-access'
                );
                expect(headers['x-iptvnator-device-key']).toBe(device);
                return route.fulfill(
                    json({
                        enabled: true,
                        revision: 1,
                        profiles: [
                            {
                                id: 'default',
                                scope: 'shared',
                                name: 'Household',
                                colour: '#123456',
                                hasPin: true,
                                kids: false,
                                sortOrder: 0,
                            },
                        ],
                    })
                );
            }
            throw Error('Unexpected synthetic request: ' + path);
        }
    );
    await page.reload();
    const picker = page.getByRole('dialog', { name: "Who's watching?" });
    await expect(
        picker.getByRole('button', { name: 'Sign in again' })
    ).toBeVisible();
    await expect(page.locator('main')).toHaveCount(0);
    await expect(picker.getByRole('alert')).toContainText(
        'Cloudflare session expired'
    );
    expect(refusals).toBe(1);
    expect(profiles).toBe(0);
    await picker.getByRole('button', { name: 'Sign in again' }).click();
    const recovery = page.getByRole('dialog', { name: 'Restore TV sign-in' });
    await expect(
        recovery.getByAltText('Scan to sign in on your phone')
    ).toBeVisible();
    await recovery.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(
        picker.getByRole('button', { name: 'Sign in again' })
    ).toBeVisible();
    expect(checks).toBe(0);
    expect((await store(page)).library?.access).toEqual(access);
    await picker.getByRole('button', { name: 'Sign in again' }).click();
    await expect(
        recovery.getByAltText('Scan to sign in on your phone')
    ).toBeVisible();
    approved = true;
    await expect(picker.getByRole('button', { name: 'Household' })).toBeVisible(
        { timeout: 20000 }
    );
    expect(starts).toBe(2);
    expect(checks).toBe(1);
    expect(profiles).toBe(1);
    const after = await store(page);
    expect(after.library?.access).toMatchObject({
        deviceKey: device,
        instanceId,
        origin,
        clientId: 'new-local-client',
        accessToken: 'new-synthetic-access',
        refreshToken: 'new-synthetic-refresh',
    });
    expect(after.favorites).toEqual(saved.favorites);
    expect(after.history).toEqual(saved.history);
    expect(after.sources).toEqual(saved.sources);
    await picker.getByRole('button', { name: 'Household' }).click();
    await expect(picker.getByLabel('Profile PIN')).toBeVisible();
    await expect(page.locator('main')).toHaveCount(0);
}
