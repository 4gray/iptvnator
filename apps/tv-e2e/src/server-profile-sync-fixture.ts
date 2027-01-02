import type { Page } from '@playwright/test';
import type { UserData } from '@iptvnator/tv/util';
import { tvOrigins } from '../ports';

/** Chromium serves the classic script over HTTP. Give just that script a
 * simulated webOS window with the packaged origin and a single DB8 row. */
export async function simulateWebOs(page: Page) {
    const manifest = await page.request.get('/appinfo.json');
    const { id } = await manifest.json();
    await page.addInitScript((owner: string) => {
        class PalmServiceBridge {
            onservicecallback?: (reply: string) => void;
            cancel() {
                this.onservicecallback = undefined;
            }
            call(uri: string, text: string) {
                const request = JSON.parse(text);
                const kind = request.query?.from ?? request.objects?.[0]?._kind;
                const key = kind?.endsWith('.personal-outbox:1')
                    ? 'mock:outbox'
                    : 'mock:db8';
                const row = JSON.parse(localStorage.getItem(key) ?? 'null');
                let result: object = { returnValue: false };
                switch (uri) {
                    case 'luna://com.palm.db/putKind':
                        result = { returnValue: request.owner === owner };
                        break;
                    case 'luna://com.palm.db/find':
                        result = {
                            returnValue: true,
                            results: row ? [row] : [],
                        };
                        break;
                    case 'luna://com.palm.db/put': {
                        const [next] = request.objects;
                        if (next._rev !== (row?._rev ?? 0)) break;
                        localStorage.setItem(
                            key,
                            JSON.stringify({ ...next, _rev: next._rev + 1 })
                        );
                        result = { returnValue: true };
                    }
                }
                queueMicrotask(() =>
                    this.onservicecallback?.(JSON.stringify(result))
                );
            }
        }
        const location = { protocol: 'file:', origin: 'file://' + owner };
        const simulatedWebOS = new Proxy(
            {},
            {
                get(_, key) {
                    if (key === 'location') return location;
                    const value = Reflect.get(window, key);
                    return typeof value === 'function' && !value.prototype
                        ? value.bind(window)
                        : value;
                },
                set: (_, key, value) => Reflect.set(window, key, value),
            }
        );
        Object.assign(window, {
            PalmSystem: { identifier: owner },
            PalmServiceBridge,
            simulatedWebOS,
        });
    }, id);
    await page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (![tvOrigins.app, tvOrigins.library].includes(url.origin))
            return route.abort();
        if (
            url.origin === tvOrigins.app &&
            /^\/assets\/.*\.js$/.test(url.pathname)
        ) {
            const response = await route.fetch();
            return route.fulfill({
                response,
                body: `(function(window){\n${await response.text()}\n})(window.simulatedWebOS);`,
            });
        }
        return route.continue();
    });
}

/** Read the committed defaults, without returning connection credentials. */
export function savedConsent(page: Page) {
    return page.evaluate(() => {
        const row = JSON.parse(localStorage.getItem('mock:db8') ?? 'null');
        if (!row) return null;
        const data: UserData = JSON.parse(row.payload).state.user.data;
        const grant = data.library?.profileSync;
        const mode = (consent?: UserData['activityReadConsent']) =>
            consent ? (consent.mode ?? 'server') : 'local';
        return {
            choice: grant?.choice ?? 'unset',
            verified: grant?.verified ?? false,
            favorites: data.favoritesMode,
            progress: mode(data.activityReadConsent),
            history: mode(data.historyReadConsent),
        };
    });
}
