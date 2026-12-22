import { test, expect, type Page } from '@playwright/test';
import { tvOrigins } from '../ports';
import { fillTvField, nav, start } from './helpers';
import type { UserData } from '@iptvnator/tv/util';

const server = tvOrigins.library;
const claimId = 'a'.repeat(43);
const secret = 'b'.repeat(43);
const token = 'c'.repeat(43);
const instanceId = 'synthetic-paired-library';

async function snapshot(page: Page) {
    return page.evaluate(
        () =>
            new Promise<UserData>((resolve, reject) => {
                const req = indexedDB.open('iptvnator-tv-user-data');
                req.onerror = () => reject(req.error);
                req.onsuccess = () => {
                    const db = req.result;
                    const tx = db.transaction('state');
                    const item = tx.objectStore('state').get('user');
                    tx.oncomplete = () => {
                        resolve(item.result?.data);
                        db.close();
                    };
                };
            })
    );
}

async function pairing(
    page: Page,
    options: {
        paused?: Promise<void>;
        mismatch?: boolean;
        failedRead?: boolean;
    } = {}
) {
    await start(page);
    let completes = 0;
    let settled = 0;
    let authorized = 0;
    let failRead = options.failedRead ?? false;
    await page.route(server + '/v1/device-pairing/start', async (route) => {
        expect(route.request().headers().authorization).toBeUndefined();
        await route.fulfill({
            json: {
                claimId,
                claimSecret: secret,
                confirmationCode: '123456',
                approvalUrl:
                    new URL(server).origin + '/approve-device/' + claimId,
            },
        });
    });
    await page.route(server + '/v1/device-pairing/complete', async (route) => {
        completes++;
        expect(route.request().postDataJSON()).toEqual({
            claimId,
            claimSecret: secret,
        });
        await options.paused;
        await route
            .fulfill({ json: { status: 'approved', token, instanceId } })
            .catch(() => undefined);
        settled++;
    });
    await page.route(server + '/v1/instance', async (route) => {
        expect(route.request().headers().authorization).toBeUndefined();
        await route.fulfill({
            json: {
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId: options.mismatch ? 'different-library' : instanceId,
                auth: 'token',
            },
        });
    });
    await page.route(server + '/v1/playlists?*', async (route) => {
        authorized++;
        expect(route.request().headers().authorization).toBe('Bearer ' + token);
        expect((await snapshot(page))?.library?.token).toBe(token);
        await route.fulfill(failRead ? { status: 503 } : { json: [] });
    });
    await nav(page, 'Settings');
    await page
        .getByRole('tab', { name: 'Library & sync', exact: false })
        .click();
    const pane = page.getByRole('region', { name: 'Server library' });
    await fillTvField(pane.getByLabel('Library server URL'), server);
    const pair = pane.getByRole('button', { name: 'Pair with phone' });
    await expect(pair).toBeEnabled({ timeout: 2500 });
    await pair.click();
    const dialog = page.getByRole('dialog', { name: 'Pair this TV' });
    return {
        pane,
        dialog,
        counts: () => ({ completes, authorized, settled }),
        allowRead: () => {
            failRead = false;
        },
    };
}

test('approved pairing survives first catalogue failure and refreshes after restart', async ({
    page,
}) => {
    const fixture = await pairing(page, { failedRead: true });
    await expect(fixture.dialog).toHaveCount(0);
    await expect(fixture.pane.getByRole('status')).toContainText(
        'Not synchronized'
    );
    expect((await snapshot(page))?.library).toMatchObject({
        url: server,
        token,
        instanceId,
        lastSync: 0,
    });
    fixture.allowRead();
    const before = fixture.counts().authorized;
    await page.reload();
    await expect
        .poll(() => fixture.counts().authorized)
        .toBeGreaterThan(before);
    await expect
        .poll(async () => (await snapshot(page))?.library?.lastSync)
        .toBeGreaterThan(0);
    expect(fixture.counts().completes).toBe(1);
});

test('failed durable credential save retries the existing approval without issuing a second claim', async ({
    page,
}) => {
    let release!: () => void;
    const paused = new Promise<void>((resolve) => {
        release = resolve;
    });
    const fixture = await pairing(page, { paused });
    await expect(fixture.dialog.getByRole('img')).toBeVisible();
    await page.screenshot({
        path: test.info().outputPath('synthetic-tv-device-pairing.png'),
    });
    await page.evaluate(() => {
        const proto = IDBObjectStore.prototype;
        const original = proto.put;
        proto.put = function (value: unknown, key?: IDBValidKey) {
            if (key === 'user')
                throw new DOMException(
                    'synthetic write refusal',
                    'QuotaExceededError'
                );
            return original.call(this, value, key);
        };
        (window as unknown as { restorePut: () => void }).restorePut = () => {
            proto.put = original;
        };
    });
    release();
    await expect(
        fixture.dialog.getByRole('button', { name: 'Retry saving pairing' })
    ).toBeVisible();
    expect((await snapshot(page))?.library).toBeUndefined();
    expect(fixture.counts().authorized).toBe(0);
    await page.evaluate(() =>
        (window as unknown as { restorePut: () => void }).restorePut()
    );
    await fixture.dialog
        .getByRole('button', { name: 'Retry saving pairing' })
        .click();
    await expect(fixture.dialog).toHaveCount(0);
    await expect(fixture.pane.getByRole('status')).toContainText('Connected');
    expect(fixture.counts().completes).toBe(1);
    expect((await snapshot(page))?.library?.token).toBe(token);
});

test('cancelling a pending claim never saves a late approved credential', async ({
    page,
}) => {
    let release!: () => void;
    const paused = new Promise<void>((resolve) => {
        release = resolve;
    });
    try {
        const fixture = await pairing(page, { paused });
        await expect.poll(() => fixture.counts().completes).toBe(1);
        await fixture.dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(fixture.dialog).toHaveCount(0);
        release();
        await expect.poll(() => fixture.counts().settled).toBe(1);
        await expect
            .poll(async () => (await snapshot(page))?.library)
            .toBeUndefined();
        expect(fixture.counts().authorized).toBe(0);
    } finally {
        release();
    }
});

test('pairing rejects a different server instance before sending the token', async ({
    page,
}) => {
    const fixture = await pairing(page, { mismatch: true });
    await expect(fixture.dialog.getByRole('alert')).toBeVisible();
    expect((await snapshot(page))?.library).toBeUndefined();
    expect(fixture.counts().authorized).toBe(0);
});
