import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_PATH as BASE, launchBrowser, serveDist } from './website-browser-support.mjs';

/**
 * The interactive parts of the "on air" redesign: the hero's channel rail, the
 * 404 screen, the download hub's OS block, the blog programme guide and the
 * compare table on a phone. Runs against the built site.
 */
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';

async function withPage(t, path, options, run) {
  const browser = await launchBrowser();
  if (!browser) {
    t.skip('no Chromium available');
    return;
  }
  const { server, origin } = await serveDist();
  try {
    const page = await browser.newPage({ userAgent: MAC, viewport: { width: 1440, height: 900 }, ...options });
    const foreign = [];
    const errors = [];
    page.on('request', (request) => {
      if (/^https?:/.test(request.url()) && !request.url().startsWith(origin)) foreign.push(request.url());
    });
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(`${origin}${BASE}${path}`, { waitUntil: 'load' });
    await run(page);
    assert.deepEqual(foreign, [], 'no third-party request');
    assert.deepEqual(errors, [], 'no script error');
  } finally {
    await browser.close();
    server.close();
  }
}

test('hero rail tunes the big screen by click and arrow keys', async (t) => {
  await withPage(t, '/', { reducedMotion: 'reduce' }, async (page) => {
    const state = () =>
      page.evaluate(() => ({
        title: document.querySelector('h1').textContent,
        image: document.querySelector('[data-hero-image]').getAttribute('src'),
        more: document.querySelector('[data-hero-secondary]').getAttribute('href'),
        current: [...document.querySelectorAll('[data-hero-channel][aria-current]')].map((row) => row.dataset.heroChannel),
        focused: document.activeElement?.dataset?.heroChannel,
      }));
    const before = await state();
    assert.deepEqual(before.current, ['0']);

    await page.click('[data-hero-channel="3"]');
    const multiview = await state();
    assert.deepEqual(multiview.current, ['3']);
    assert.equal(multiview.more, '#multiview');
    assert.notEqual(multiview.title, before.title);
    assert.notEqual(multiview.image, before.image);

    await page.keyboard.press('ArrowDown');
    assert.equal((await state()).focused, '4', 'focus follows the channel');
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
    assert.deepEqual(await state(), { ...before, focused: '0' }, 'the rail wraps back to the first channel');
  });
});

test('home page without JavaScript: content is visible and the rail links to real sections', async (t) => {
  await withPage(t, '/', { javaScriptEnabled: false }, async (page) => {
    for (const row of await page.locator('[data-hero-channel]').all()) {
      const target = await row.getAttribute('href');
      assert.equal(await page.locator(`section${target}`).count(), 1, `${target} exists`);
    }
    const opacity = await page.locator('#features h3').first().evaluate((el) => {
      let value = 1;
      for (let node = el; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity);
      return value;
    });
    assert.equal(opacity, 1);
  });
});

test('404: useful links, and Retune shows the test card and comes back', async (t) => {
  await withPage(t, '/404.html', {}, async (page) => {
    for (const path of ['/', '/guides/', '/download/', '/blog/']) {
      assert.ok(await page.locator(`main a[href="${BASE}${path}"]`).count(), `links to ${path}`);
    }
    const plate = page.locator('[data-plate]');
    await page.click('[data-retune]');
    assert.match(await plate.textContent(), /TEST CARD/);
    await page.waitForFunction(() => document.querySelector('[data-plate]').textContent.includes('NO SIGNAL'));
    assert.equal(await page.locator('[data-test-card]').isVisible(), false);
  });
});

test('download hub: a Mac gets two equal buttons, and macOS leaves the other screens', async (t) => {
  await withPage(t, '/download/', {}, async (page) => {
    assert.deepEqual(await page.locator('h1').allTextContents(), ['IPTVnator for macOS']);
    const widths = await page.locator('[data-stage="macos"] [data-download]').evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().width)));
    assert.equal(widths.length, 2);
    assert.equal(widths[0], widths[1]);
    assert.deepEqual(await page.locator('[data-screen]').evaluateAll((all) => all.map((el) => el.dataset.screen)), ['windows', 'linux', 'browser', 'tv']);
  });
});

test('blog programme: filter and search narrow the lanes', async (t) => {
  await withPage(t, '/blog/', {}, async (page) => {
    const lanes = () => page.locator('.lane h2').evaluateAll((all) => all.filter((el) => el.getClientRects().length).map((el) => el.textContent));
    assert.deepEqual(await lanes(), ['Releases', 'Set up', 'Watching', 'TV & server', 'Notices']);
    await page.getByRole('radio', { name: 'Releases' }).check({ force: true });
    assert.deepEqual(await lanes(), ['Releases']);
    await page.getByRole('radio', { name: 'Everything' }).check({ force: true });
    await page.fill('[data-programme-search]', 'multiview');
    const found = await page.locator('.blocks li:not([hidden]) .block-title').allTextContents();
    assert.ok(found.some((title) => /multiview/i.test(title)));
    assert.ok(found.length < 10);

    await page.fill('[data-programme-search]', '');
    const overlaps = await page.locator('.lane').evaluateAll((all) =>
      all.flatMap((lane) => {
        const boxes = [...lane.querySelectorAll('li')].map((li) => li.getBoundingClientRect());
        return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
      }).length,
    );
    assert.equal(overlaps, 0, 'no two blocks of a lane overlap');
  });
});

test('compare table stacks on a phone instead of scrolling sideways', async (t) => {
  await withPage(t, '/compare/playback-engines/', { viewport: { width: 390, height: 844 } }, async (page) => {
    const box = await page.locator('table').first().boundingBox();
    assert.ok(box.width <= 390, `table is ${box.width}px wide`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  });
});
