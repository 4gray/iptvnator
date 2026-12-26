import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE_PATH as BASE, distRoot, launchBrowser, serveDist } from './website-browser-support.mjs';

/**
 * The home page "Flip through the app" channel switcher.
 *
 * The structural half reads the built HTML: a vertical tablist with one
 * selected channel, roving tabindex, and a panel per channel. The
 * interaction half serves the build over HTTP and drives it in Chromium:
 * autoplay advances, hover and focus pause independently, arrow keys move
 * the selection together with the panel, caption and on-screen badge, and
 * `prefers-reduced-motion` turns autoplay off. Without a Chromium the browser
 * half is skipped locally and fails in CI (see website-browser-support.mjs).
 */

const CHANNELS = ['dashboard', 'live-tv', 'epg', 'movies', 'series', 'downloads', 'settings'];

test('showcase markup: a vertical tablist with one selected channel and a panel each', async () => {
  const html = await readFile(join(distRoot, 'index.html'), 'utf8');
  assert.match(html, /<section id="screenshots"/);
  assert.match(html, /role="tablist"[^>]*aria-orientation="vertical"/);

  const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
  assert.equal(tabs.length, CHANNELS.length, 'one tab per channel');
  for (const [i, tab] of tabs.entries()) {
    assert.match(tab, new RegExp(`data-channel="${CHANNELS[i]}"`));
    assert.match(tab, new RegExp(`aria-controls="screen-panel-${CHANNELS[i]}"`));
    assert.match(tab, new RegExp(`aria-selected="${i === 0 ? 'true' : 'false'}"`));
    assert.match(tab, new RegExp(`tabindex="${i === 0 ? '0' : '-1'}"`));
  }

  const panels = [...html.matchAll(/<div[^>]*role="tabpanel"[^>]*>/g)].map((m) => m[0]);
  assert.equal(panels.length, CHANNELS.length, 'one panel per channel');
  for (const [i, panel] of panels.entries()) {
    assert.match(panel, new RegExp(`id="screen-panel-${CHANNELS[i]}"`));
    assert.match(panel, new RegExp(`aria-labelledby="screen-tab-${CHANNELS[i]}"`));
    assert.match(panel, new RegExp(`aria-hidden="${i === 0 ? 'false' : 'true'}"`));
  }
  assert.match(html, /href="\/iptvnator\/features\/epg\/"/, 'captions link into the feature pages');
  const toggleTag = html.match(/<button[^>]*data-autoplay-toggle[^>]*>/)?.[0];
  assert.ok(toggleTag && /aria-label="Pause auto-advance"/.test(toggleTag), 'a persistent pause control ships in the markup');
  assert.doesNotMatch(toggleTag, /aria-pressed/, 'the control is an action button, not a toggle with a changing name');
  assert.match(html, /channel-osd[^"]*motion-reduce:transition-none/, 'the OSD slide is off under reduced motion');
  assert.match(html, /channel-panel[^"]*motion-reduce:transition-none/, 'the panel fade is off under reduced motion');
  const tablist = html.match(/<div role="tablist"[\s\S]*?<\/div>/)?.[0];
  assert.ok(tablist, 'tablist element');
  assert.equal((tablist.match(/<button/g) ?? []).length, CHANNELS.length, 'the tablist holds exactly the tabs');
  assert.doesNotMatch(tablist, /data-autoplay-toggle/, 'the pause control lives outside the tablist');

  const frames = panels.map((panel) => html.slice(html.indexOf(panel)).match(/<img[^>]*>/)[0]);
  assert.equal(frames.filter((img) => / src="/.test(img)).length, 1, 'only the first frame ships with a src');
  assert.ok(frames.every((img) => /data-src="\/iptvnator\/screenshots\//.test(img)), 'every frame carries its data-src');
});

const selectedChannel = (page) => page.$eval('.channel-tab[aria-selected="true"]', (el) => el.dataset.channel);
const progressWidth = (page) =>
  page.$eval('.channel-tab[aria-selected="true"] .channel-progress', (el) => parseFloat(el.style.width) || 0);
const hiddenPanels = (page) => page.$$eval('.channel-panel', (els) => els.map((el) => el.getAttribute('aria-hidden')));

// Advance the real autoplay loop on demand, leaving layout and input to Chromium.
async function installClock(page) {
  const start = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 60_000));
}

async function scrollShowcase(page, visible) {
  if (visible) {
    await page.locator('#screenshots').scrollIntoViewIfNeeded();
    await page.mouse.move(5, 5);
  } else {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  }
  // IntersectionObserver runs on the browser's rendering cycle, outside the clock.
  const onScreen = await page.locator('[data-channel-switcher]').evaluate((el) =>
    new Promise((resolve) => {
      const observer = new IntersectionObserver(([entry]) => {
        observer.disconnect();
        resolve(entry.isIntersecting);
      });
      observer.observe(el);
    }));
  assert.equal(onScreen, visible);
}

test('showcase interaction: autoplay, pausing, keyboard and synchronized state', async (t) => {
  const browser = await launchBrowser();
  if (!browser) {
    t.skip('no Chromium available for the browser half');
    return;
  }
  const { server, origin } = await serveDist();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await installClock(page);
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    // Count scheduled animation frames so a paused switcher can be shown to schedule none.
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      window.__rafCount = 0;
      window.requestAnimationFrame = (cb) => {
        window.__rafCount += 1;
        return raf(cb);
      };
    });
    const rafCount = (p) => p.evaluate(() => window.__rafCount);
    await page.goto(`${origin}${BASE}/`, { waitUntil: 'networkidle' });
    await scrollShowcase(page, true);

    await page.clock.runFor(400);
    assert.ok((await progressWidth(page)) > 5, 'the dwell advances while visible');
    assert.equal(await selectedChannel(page), 'dashboard', 'autoplay starts on the first channel');
    const loaded = (p) => p.$$eval('.channel-panel img', (els) => els.map((el) => Boolean(el.getAttribute('src'))));
    assert.deepEqual(await loaded(page), [true, true, false, false, false, false, false], 'only the shown frame and the next one have a src');

    // The dwell really rolls over: tab, panel, caption and badge all move to channel 02.
    await page.clock.fastForward(7000);
    assert.equal(await selectedChannel(page), 'live-tv');
    assert.deepEqual(await hiddenPanels(page), ['true', 'false', 'true', 'true', 'true', 'true', 'true'], 'the panel follows autoplay');
    assert.equal(await page.$eval('[data-caption-label]', (el) => el.textContent.trim()), 'Live TV');
    assert.equal(await page.$eval('[data-osd-number]', (el) => el.textContent.trim()), 'CH 02');
    assert.deepEqual((await loaded(page)).slice(0, 3), [true, true, true], 'autoplay preloads the frame after the new channel');

    // The toggle pauses until pressed again, whatever the pointer and focus do.
    const toggle = page.locator('[data-autoplay-toggle]');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-label'), 'Resume auto-advance');
    await page.mouse.move(5, 5);
    await page.evaluate(() => document.activeElement?.blur());
    const stoppedAt = await progressWidth(page);
    await page.clock.runFor(200);
    const framesAtPause = await rafCount(page);
    await page.clock.runFor(600);
    assert.ok(Math.abs((await progressWidth(page)) - stoppedAt) < 0.5, 'the toggle keeps autoplay paused after mouseleave and blur');
    assert.equal(await rafCount(page), framesAtPause, 'a paused switcher schedules no animation frames');

    // A channel picked while paused does not preload its successor; resuming fetches it.
    await page.locator('.channel-tab').nth(3).click();
    assert.equal(await selectedChannel(page), 'movies');
    assert.deepEqual((await loaded(page)).slice(3, 5), [true, false], 'paused: the picked frame loads, its successor does not');
    await page.mouse.move(5, 5);
    await page.evaluate(() => document.activeElement?.blur());
    await page.clock.runFor(300);
    const pausedOnMovies = await progressWidth(page);
    assert.ok(pausedOnMovies < 0.5, 'still paused on the newly picked channel');

    // Scrolling away and back while paused must not fetch the successor either.
    await scrollShowcase(page, false);
    await scrollShowcase(page, true);
    await page.clock.runFor(400);
    assert.deepEqual((await loaded(page)).slice(3, 5), [true, false], 'returning to a paused switcher loads no successor');
    assert.ok((await progressWidth(page)) < 0.5, 'still paused after returning');

    // Resume restarts autoplay at once, with the pointer and the focus still on the button.
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-label'), 'Pause auto-advance');
    assert.deepEqual((await loaded(page)).slice(3, 5), [true, true], 'resuming preloads the successor');
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-autoplay-toggle')), true, 'the button keeps focus');
    assert.ok((await progressWidth(page)) < 3, 'time spent paused is not counted against the picked channel');
    await page.clock.runFor(500);
    assert.ok((await progressWidth(page)) > pausedOnMovies + 2, 'autoplay runs while the toggle is focused and hovered');
    await page.mouse.move(5, 5);
    await page.evaluate(() => document.activeElement?.blur());

    // Hover pauses.
    await page.locator('.channel-tab').nth(2).hover();
    await page.clock.runFor(150);
    const pausedAt = await progressWidth(page);
    await page.clock.runFor(700);
    assert.ok(Math.abs((await progressWidth(page)) - pausedAt) < 0.5, 'progress holds while hovered');
    await page.mouse.move(5, 5);
    await page.clock.runFor(400);
    const resumed = await progressWidth(page);
    assert.ok(resumed >= pausedAt && resumed < pausedAt + 15, `progress resumes from where it paused (${pausedAt} → ${resumed})`);

    // Clicking selects immediately and focus keeps the pause after the pointer leaves.
    await page.locator('.channel-tab').nth(2).hover();
    await page.locator('.channel-tab').nth(2).click();
    assert.equal(await selectedChannel(page), 'epg');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.channel), 'epg', 'click moves focus to the tab');
    await page.mouse.move(5, 5);
    await page.clock.runFor(900);
    assert.equal(await progressWidth(page), 0, 'a focused tab keeps autoplay paused after mouseleave');
    assert.equal(await selectedChannel(page), 'epg');

    // Keyboard: ArrowDown / ArrowUp / End / Home move selection, focus, panel, caption and badge together.
    await page.keyboard.press('ArrowDown');
    assert.equal(await selectedChannel(page), 'movies');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.channel), 'movies');
    assert.deepEqual(await hiddenPanels(page), ['true', 'true', 'true', 'false', 'true', 'true', 'true']);
    assert.equal(await page.$eval('[data-caption-label]', (el) => el.textContent.trim()), 'Movies');
    assert.equal(await page.$eval('[data-osd-number]', (el) => el.textContent.trim()), 'CH 04');
    assert.deepEqual((await loaded(page)).slice(2, 5), [true, true, true], 'a shown frame and its successor get their src');
    assert.equal(await page.$eval('.channel-osd', (el) => el.classList.contains('opacity-0')), false, 'badge shows on switch');
    await page.keyboard.press('ArrowUp');
    assert.equal(await selectedChannel(page), 'epg');
    await page.keyboard.press('End');
    assert.equal(await selectedChannel(page), 'settings');
    await page.keyboard.press('ArrowDown');
    assert.equal(await selectedChannel(page), 'dashboard', 'ArrowDown wraps around');
    await page.keyboard.press('Home');
    assert.equal(await selectedChannel(page), 'dashboard');
    const tabIndexes = await page.$$eval('.channel-tab', (els) => els.map((el) => el.tabIndex));
    assert.deepEqual(tabIndexes, [0, -1, -1, -1, -1, -1, -1], 'roving tabindex follows the selection');

    // Blurring the list resumes autoplay.
    await page.evaluate(() => document.activeElement?.blur());
    await page.clock.runFor(400);
    assert.ok((await progressWidth(page)) > 5, 'autoplay resumes after blur');

    // Scrolling the block away pauses the dwell; scrolling back resumes it from the same mark.
    await scrollShowcase(page, false);
    const whileAway = await progressWidth(page);
    await page.clock.runFor(700);
    const stillAway = await progressWidth(page);
    assert.ok(Math.abs(stillAway - whileAway) < 0.5, `progress holds while offscreen (${whileAway} → ${stillAway})`);
    await scrollShowcase(page, true);
    await page.clock.runFor(400);
    const afterReturn = await progressWidth(page);
    assert.ok(afterReturn >= whileAway && afterReturn < whileAway + 15, `progress resumes after scrolling back (${whileAway} → ${afterReturn})`);
    // A hidden document pauses the dwell: no frames, progress frozen, resumes on return.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.runFor(150);
    const hiddenAt = await progressWidth(page);
    const framesWhileHidden = await rafCount(page);
    await page.clock.runFor(600);
    assert.ok(Math.abs((await progressWidth(page)) - hiddenAt) < 0.5, 'progress holds while the document is hidden');
    assert.equal(await rafCount(page), framesWhileHidden, 'no frames while the document is hidden');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.runFor(400);
    assert.ok((await progressWidth(page)) > hiddenAt, 'the dwell resumes when the document is visible again');

    // Reduced motion switched on at runtime stops autoplay and hides the control; switching it off restores both.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await toggle.waitFor({ state: 'hidden' });
    await page.clock.runFor(150);
    const reducedAt = await progressWidth(page);
    await page.clock.runFor(600);
    assert.ok(Math.abs((await progressWidth(page)) - reducedAt) < 0.5, 'autoplay stops when reduced motion is enabled at runtime');
    assert.equal(await page.locator('[data-autoplay-toggle]').isVisible(), false, 'the pause control hides under reduced motion');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await toggle.waitFor({ state: 'visible' });
    await page.clock.runFor(400);
    assert.ok((await progressWidth(page)) > reducedAt, 'autoplay resumes when the preference is cleared');
    assert.equal(await page.locator('[data-autoplay-toggle]').isVisible(), true, 'the pause control returns');

    assert.deepEqual(errors, []);
    await page.close();

    // Reduced motion: no autoplay at all.
    const calm = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await installClock(calm);
    await calm.goto(`${origin}${BASE}/`, { waitUntil: 'networkidle' });
    await scrollShowcase(calm, true);
    await calm.clock.runFor(1500);
    assert.equal(await progressWidth(calm), 0, 'no progress under prefers-reduced-motion');
    assert.deepEqual(await loaded(calm), [true, false, false, false, false, false, false], 'no prefetch when autoplay is off');
    assert.equal(await selectedChannel(calm), 'dashboard');
    assert.equal(await calm.locator('[data-autoplay-toggle]').isVisible(), false, 'no pause control when nothing advances');
    await calm.keyboard.press('Tab');
    await calm.locator('.channel-tab').nth(1).click();
    assert.equal(await selectedChannel(calm), 'live-tv', 'manual switching still works');
    assert.deepEqual(await loaded(calm), [true, true, false, false, false, false, false], 'a manual switch loads only the chosen frame under reduced motion');
    await calm.close();
  } finally {
    await browser.close();
    server.close();
  }
});
