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
        legacyFocus: false,
    });
    await addSource(page, 'xtream', { username: 'large', password: 'large' });
    await nav(page, 'Movies');
    await expect(page.locator('.poster-card')).toHaveCount(60);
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
            [Promise.prototype, 'finally'],
            [Object, 'entries'],
            [Object, 'values'],
            [Element.prototype, 'scrollTo'],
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
                aborted: controller.signal.aborted,
                value,
                rejection,
                entries: Object.entries({ x: 1 }),
                values: Object.values({ x: 1 }),
                focus: document.documentElement.classList.contains(
                    'tv-legacy-focus'
                ),
            };
        })
    ).toEqual({
        events: 1,
        aborted: true,
        value: 42,
        rejection: 'original',
        entries: [['x', 1]],
        values: [1],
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
    await expect(page.locator('.poster-card')).toHaveCount(60);
    const columns = await page.locator('.poster-grid').evaluate((grid) => {
        const cards = Array.from(grid.children) as HTMLElement[];
        return cards.filter((card) => card.offsetTop === cards[0].offsetTop)
            .length;
    });
    expect(columns).toBe(6);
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
        '120'
    );
});
