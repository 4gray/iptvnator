import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { workspaceRoot } from '@nx/devkit';
import { addSource, nav, start } from './helpers';

test('one TV bundle leaves native modern browser capabilities and Grid untouched', async ({
    page,
}) => {
    await page.addInitScript(() =>
        Object.assign(window, {
            originalAbort: AbortController,
            originalFinally: Promise.prototype.finally,
            originalEntries: Object.entries,
            originalValues: Object.values,
            originalScrollTo: Element.prototype.scrollTo,
            originalPadStart: String.prototype.padStart,
            originalFetch: window.fetch,
        })
    );
    await start(page);
    expect(
        await page.evaluate(() => {
            const w = window as unknown as Record<string, unknown>;
            return {
                abort: AbortController === w.originalAbort,
                finally: Promise.prototype.finally === w.originalFinally,
                entries: Object.entries === w.originalEntries,
                values: Object.values === w.originalValues,
                scroll: Element.prototype.scrollTo === w.originalScrollTo,
                padStart: String.prototype.padStart === w.originalPadStart,
                fetch: window.fetch === w.originalFetch,
                legacyFetch: w.__IPTVNATOR_LEGACY_FETCH__ === true,
                legacyFocus:
                    document.documentElement.classList.contains(
                        'tv-legacy-focus'
                    ),
            };
        })
    ).toEqual({
        abort: true,
        finally: true,
        entries: true,
        values: true,
        scroll: true,
        padStart: true,
        fetch: true,
        legacyFetch: false,
        legacyFocus: false,
    });
    await addSource(page, 'xtream', { username: 'large', password: 'large' });
    await nav(page, 'Movies');
    await expect(page.locator('.poster-card')).toHaveCount(40);
    await expect(page.locator('.poster-grid')).toHaveCSS('display', 'grid');
    await expect(
        page.locator('[data-focus="nav:movies"] .nav-label')
    ).toHaveCSS('opacity', '0');
    await page.screenshot({
        path: test.info().outputPath('modern-grid-synthetic.png'),
    });
});

test('the same bundle supplies only missing capabilities and keeps the legacy rail and catalogue usable', async ({
    page,
}) => {
    await page.addInitScript(() => {
        const originalFetch = window.fetch.bind(window);
        // Chrome 53 accepts fetch options without acting on the signal.
        window.fetch = (input, init) => {
            const options = { ...init };
            delete options.signal;
            return originalFetch(input, options);
        };
        for (const [target, key] of [
            [window, 'AbortController'],
            [window, 'BigInt'],
            [Promise.prototype, 'finally'],
            [Object, 'entries'],
            [Object, 'values'],
            [Element.prototype, 'scrollTo'],
            [String.prototype, 'padStart'],
        ] as const)
            Object.defineProperty(target, key, {
                value: undefined,
                configurable: true,
                writable: true,
            });
        const query = Document.prototype.querySelector;
        Document.prototype.querySelector = function (selector: string) {
            if (selector.includes(':focus-within'))
                throw new DOMException('Unsupported selector', 'SyntaxError');
            return query.call(this, selector);
        };
    });
    await start(page);
    expect(
        await page.evaluate(async () => {
            const controller = new AbortController();
            let events = 0;
            controller.signal.addEventListener('abort', () => events++);
            controller.abort();
            controller.abort();
            const value = await Promise.resolve(42).finally(() => undefined);
            const rejection = await Promise.reject(new Error('original'))
                .finally(() => undefined)
                .catch((e) => e.message);
            return {
                events,
                bigInt: typeof window.BigInt,
                legacyFetch:
                    (window as unknown as Record<string, unknown>)
                        .__IPTVNATOR_LEGACY_FETCH__ === true,
                aborted: controller.signal.aborted,
                value,
                rejection,
                entries: Object.entries({ x: 1 }),
                values: Object.values({ x: 1 }),
                padding: [
                    '1'.padStart(2, '0'),
                    'x'.padStart(6, 'ab'),
                    'abcd'.padStart(2),
                    'x'.padStart(3, ''),
                    'x'.padStart(3),
                ],
                focus: document.documentElement.classList.contains(
                    'tv-legacy-focus'
                ),
            };
        })
    ).toEqual({
        events: 1,
        bigInt: 'undefined',
        legacyFetch: true,
        aborted: true,
        value: 42,
        rejection: 'original',
        entries: [['x', 1]],
        values: [1],
        padding: ['01', 'ababax', 'abcd', 'x', '  x'],
        focus: true,
    });
    await page.locator('[data-focus="nav:sources"]').focus();
    await expect(page.locator('aside')).toHaveClass(/tv-focus-within/);
    await expect(
        page.locator('[data-focus="nav:sources"] .nav-label')
    ).toHaveCSS('opacity', '1');
    const legacyCss = readFileSync(
        resolve(workspaceRoot, 'apps/tv/src/legacy-layout.css'),
        'utf8'
    );
    await page.addStyleTag({
        content: legacyCss.replace(
            /@supports not \(display: grid\)/g,
            '@supports (display: grid)'
        ),
    });
    await addSource(page, 'xtream', { username: 'large', password: 'large' });
    await nav(page, 'Movies');
    await expect(page.locator('.poster-grid')).toHaveCSS('display', 'flex');
    await expect(page.locator('.poster-card')).toHaveCount(40);
    const columns = await page.locator('.poster-grid').evaluate((grid) => {
        const cards = Array.from(grid.children) as HTMLElement[];
        return cards.filter((card) => card.offsetTop === cards[0].offsetTop)
            .length;
    });
    expect(columns).toBe(7);
    await expect(
        page.locator('[data-focus="nav:movies"] .nav-label')
    ).toHaveCSS('opacity', '0');
    await page.screenshot({
        path: test.info().outputPath('legacy-flex-synthetic.png'),
    });
    await page.locator('main').evaluate((e) => {
        e.scrollTop = e.scrollHeight;
    });
    await expect(page.locator('.virtual-collection')).toHaveAttribute(
        'data-loaded',
        '80'
    );
});

test('legacy channel numbers and episodes without artwork render', async ({
    page,
}) => {
    await page.addInitScript(() => {
        Object.defineProperty(String.prototype, 'padStart', {
            value: undefined,
            configurable: true,
            writable: true,
        });
    });
    await start(page);
    await addSource(page, 'xtream');
    await nav(page, 'TV');
    await expect(page.locator('.channel-number').first()).toHaveText('01');
    await page.route('**/xtream?**', async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') !==
            'get_series_info'
        )
            return route.fallback();
        const response = await route.fetch();
        const body = await response.json();
        for (const episodes of Object.values(body.payload.episodes) as {
            info: { movie_image?: string };
        }[][])
            for (const episode of episodes) episode.info.movie_image = '';
        await route.fulfill({ response, json: body });
    });
    await nav(page, 'Series');
    await page.locator('.poster-card').first().click();
    await expect(page.locator('.episode-number').first()).toHaveText('01');
});

test('legacy fetch rejects when headers or response body are interrupted', async ({
    page,
}) => {
    await page.addInitScript(() => {
        const nativeFetch = window.fetch.bind(window);
        let calls = 0;
        Object.assign(window, {
            legacyFetchCalls: () => calls,
        });
        window.fetch = (input, init) => {
            if (String(input).includes('/legacy-fetch-test/')) {
                calls++;
                if (String(input).endsWith('/headers'))
                    return new Promise<Response>(() => undefined);
                const response = new Response('{}');
                for (const method of ['json', 'text'] as const)
                    Object.defineProperty(response, method, {
                        value: () => new Promise(() => undefined),
                        configurable: true,
                    });
                return Promise.resolve(response);
            }
            const options = { ...init };
            delete options.signal;
            return nativeFetch(input, options);
        };
        Object.defineProperty(window, 'AbortController', {
            value: undefined,
            configurable: true,
            writable: true,
        });
    });
    await start(page);
    const result = await page.evaluate(async () => {
        const w = window as unknown as { legacyFetchCalls: () => number };
        const expectAbort = async (promise: Promise<unknown>) =>
            Promise.race([
                promise.then(
                    () => 'resolved',
                    (error: Error) => error.name
                ),
                new Promise<string>((resolve) =>
                    setTimeout(() => resolve('pending'), 250)
                ),
            ]);
        const pre = new AbortController();
        pre.abort();
        const startCalls = w.legacyFetchCalls();
        const already = await expectAbort(
            fetch('/legacy-fetch-test/headers', { signal: pre.signal })
        );
        const preFetchCalls = w.legacyFetchCalls() - startCalls;
        const active = new AbortController();
        const request = fetch('/legacy-fetch-test/headers', {
            signal: active.signal,
        });
        setTimeout(() => active.abort(), 10);
        const headers = await expectAbort(request);
        const bodies = [];
        for (const method of ['json', 'text'] as const) {
            const body = new AbortController();
            const response = await fetch('/legacy-fetch-test/body', {
                signal: body.signal,
            });
            const pending = response[method]();
            setTimeout(() => body.abort(), 10);
            bodies.push(await expectAbort(pending));
        }
        return { already, preFetchCalls, headers, bodies };
    });
    expect(result).toEqual({
        already: 'AbortError',
        preFetchCalls: 0,
        headers: 'AbortError',
        bodies: ['AbortError', 'AbortError'],
    });
});
