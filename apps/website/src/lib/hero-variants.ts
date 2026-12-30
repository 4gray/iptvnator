import { existsSync } from 'node:fs';
import { base, publicDir } from 'astro:config/server';

/** Widths of the WebP siblings, e.g. `announce-800w.webp` next to `announce.png`. */
const VARIANT_WIDTHS = [800, 1600];

/** Rendered widths, from the page grids: `.wrap` with its padding, and the 48rem post column. */
export const HERO_SIZES = {
  card: '(min-width: 1024px) 392px, (min-width: 640px) 50vw, 100vw',
  featured: '(min-width: 1280px) 592px, (min-width: 768px) 50vw, 100vw',
  post: '(min-width: 832px) 768px, 100vw',
};

/**
 * `srcset` and `sizes` for a hero image that has WebP siblings in `public/`,
 * or nothing, so the `<img>` keeps its original `src`. The frontmatter
 * `heroImage` stays the original file: link previews and JSON-LD read it.
 */
export function heroSources(heroImage: string, sizes: string): { srcset?: string; sizes?: string } {
  const prefix = `${base.replace(/\/$/, '')}/`;
  if (!heroImage.startsWith(prefix)) return {};
  const srcset = VARIANT_WIDTHS.map((width) => ({
    width,
    url: heroImage.replace(/\.(png|jpe?g)$/i, `-${width}w.webp`),
  }))
    .filter(({ url }) => url !== heroImage && existsSync(new URL(url.slice(prefix.length), publicDir)))
    .map(({ url, width }) => `${url} ${width}w`)
    .join(', ');
  return srcset ? { srcset, sizes } : {};
}
