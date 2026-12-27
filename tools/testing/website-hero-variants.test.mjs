import { access, readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

/**
 * Heavy hero images have 800 and 1600 px WebP siblings. Cards and post heroes
 * offer them through `srcset`; link previews and JSON-LD keep the original.
 */

const distRoot = new URL('../../dist/apps/website/', import.meta.url);
const BASE = '/iptvnator/';
const COVER = `${BASE}blog/v0-26/announce.png`;

const readDoc = async (relativePath) =>
  new JSDOM(await readFile(new URL(relativePath, distRoot), 'utf8')).window.document;

const variants = (original) =>
  [800, 1600].map((width) => `${original.replace(/\.png$/, '')}-${width}w.webp ${width}w`).join(', ');

test('a heavy cover is offered as WebP on cards and in its post', async () => {
  const cases = [
    ['blog/tag/release/index.html', 'article.card-panel img'],
    ['blog/v0-26-release-notes/index.html', 'article header + img'],
  ];
  for (const [page, selector] of cases) {
    const image = [...(await readDoc(page)).querySelectorAll(selector)].find(
      (candidate) => candidate.getAttribute('src') === COVER,
    );
    assert.ok(image, `${page}: cover image`);
    assert.equal(image.getAttribute('srcset'), variants(COVER), page);
    assert.ok(image.getAttribute('sizes'), `${page}: sizes`);
  }
});

test('the featured card offers WebP when its hero has siblings', async () => {
  for (const page of ['index.html', 'blog/index.html']) {
    const image = (await readDoc(page)).querySelector('article.card-panel .grid img');
    const src = image.getAttribute('src');
    const sibling = new URL(src.slice(BASE.length).replace(/\.\w+$/, '-800w.webp'), distRoot);
    const hasSibling = await access(sibling).then(() => true, () => false);
    assert.equal(image.hasAttribute('srcset'), hasSibling, `${page}: ${src}`);
  }
});

test('link previews and JSON-LD keep the original cover', async () => {
  const doc = await readDoc('blog/v0-26-release-notes/index.html');
  const url = `https://4gray.github.io${COVER}`;
  assert.equal(doc.querySelector('meta[property="og:image"]').content, url);
  assert.equal(doc.querySelector('meta[name="twitter:image"], meta[property="twitter:image"]').content, url);
  const schemas = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap((script) =>
    JSON.parse(script.textContent),
  );
  assert.equal(schemas.find((schema) => schema['@type'] === 'BlogPosting').image, url);
});

test('images without siblings, and heroes the body repeats, keep only the original', async () => {
  const plain = await readDoc('blog/v0-23-release-notes/index.html');
  assert.equal(plain.querySelector('article header + img').hasAttribute('srcset'), false);
  // The body loads the full PNG as well, so a variant would be one more download.
  const repeated = await readDoc('blog/alternative-sources-guide/index.html');
  assert.equal(repeated.querySelector('article header + img').hasAttribute('srcset'), false);
});

test('every srcset file is published', async () => {
  const pages = (await readdir(distRoot, { recursive: true })).filter((path) => path.endsWith('.html'));
  const urls = new Set();
  for (const page of pages) {
    for (const image of (await readDoc(page)).querySelectorAll('img[srcset]')) {
      for (const candidate of image.getAttribute('srcset').split(',')) {
        urls.add(candidate.trim().split(/\s+/)[0]);
      }
    }
  }
  assert.ok(urls.size > 0);
  for (const url of urls) {
    assert.ok(url.startsWith(BASE), url);
    await access(new URL(url.slice(BASE.length), distRoot));
  }
});
