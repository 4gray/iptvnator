import { expect, type APIRequestContext, type Page } from '@playwright/test';
import type { UserData } from '@iptvnator/tv/util';
import { tvOrigins } from '../ports';
import { fillTvField, nav } from './helpers';

export const server = tvOrigins.library;
export const headers = { Authorization: 'Bearer tv-library-test' };
export const libraryDocument = (
    id: string,
    fields: Record<string, unknown> = {}
) => ({
    _id: id,
    title: `Shared ${id}`,
    importDate: '',
    lastUsage: '',
    autoRefresh: false,
    count: 0,
    ...fields,
});
export async function put(
    request: APIRequestContext,
    id: string,
    fields: Record<string, unknown>
) {
    const response = await request.put(`${server}/v1/playlists/${id}`, {
        headers,
        data: libraryDocument(id, fields),
    });
    expect(response.ok()).toBeTruthy();
}
export async function connect(page: Page) {
    await nav(page, 'Settings');
    await page
        .getByRole('tab', { name: 'Library & sync', exact: false })
        .click();
    const pane = page.getByRole('region', { name: 'Server library' });
    await fillTvField(pane.getByLabel('Library server URL'), server);
    await fillTvField(
        pane.getByLabel('Library access token (if required)'),
        'tv-library-test'
    );
    await pane
        .getByRole('button', { name: 'Connect library', exact: true })
        .click();
    await expect(pane.getByRole('status')).toContainText('Connected');
    return pane;
}
export async function snapshot(page: Page) {
    return page.evaluate(
        async () =>
            new Promise<UserData>((resolve) => {
                const req = indexedDB.open('iptvnator-tv-user-data');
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
