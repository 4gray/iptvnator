import type { Page } from '@playwright/test';
import type { ProfilePersonalState } from '@iptvnator/tv/util';

export async function readNamedState(
    page: Page,
    binding: string
): Promise<ProfilePersonalState> {
    return page.evaluate(
        (binding) =>
            new Promise((resolve, reject) => {
                const request = indexedDB.open('iptvnator-tv-user-data', 1);
                request.onerror = () => reject(request.error);
                request.onsuccess = () => {
                    const db = request.result;
                    const tx = db.transaction('state');
                    const row = tx.objectStore('state').get(binding);
                    tx.oncomplete = () => {
                        db.close();
                        resolve(row.result?.data);
                    };
                    tx.onabort = () => reject(tx.error);
                };
            }),
        binding
    );
}
