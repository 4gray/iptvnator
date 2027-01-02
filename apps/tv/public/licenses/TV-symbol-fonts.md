# IPTVnator TV symbol font fallbacks

The TV uses static, locally bundled WOFF2 subsets of **Noto Sans Symbols 2**
and **Noto Sans Math**, copyright 2022 The Noto Project Authors, licensed under
the SIL Open Font License 1.1. See the corresponding full OFL documents here.
The modified subsets have distinct family/PostScript names (IPTVnator TV
Symbols, IPTVnator TV Pictographs and IPTVnator TV Math). The original Latin face remains first in the
font stacks, and other scripts retain system fallback.

Source: official Google Fonts repository, immutable commit
`ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9`:

- [Noto Sans Symbols 2 regular](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/notosanssymbols2)
  TTF SHA-256 `7d5fb73b7ca67a6798101741f5d280a3d016a56a197afcd4199dbb57b4b82a21`.
- [Noto Sans Math regular](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl/notosansmath)
  TTF SHA-256 `3f495fe933c06786e4d5f6d86b8ee70b6753a68ee3b9d87528726de0f6e2c47d`.

Build locally with pinned FontTools 4.61.1 and Brotli 1.2.0, using both verified
original TTFs and the script `apps/tv/scripts/build-symbol-fonts.py`.
The generator checks source hashes, selects explicit symbol blocks, renames
the subsets, creates static WOFF2 and exact disjoint Unicode ranges.

| Asset | Codepoints | Bytes | SHA-256 |
| --- | ---: | ---: | --- |
| tv-symbols.woff2 | 691 | 74,596 | c76f3a035fd3fb9abdacf91be87965575b80a17381ac34ae747857371eca9a1a |
| tv-symbols-pictographs.woff2 | 1,046 | 256,700 | bc22c3dd3f40714874f136aec8b2ad995297174a5a233a0b3608a41283b52cc9 |
| tv-math.woff2 | 1,130 | 108,036 | 0c77e68353dd7c14cb4b68d34dfb8c74059e5722e640ab02f2dc8c5c72c13190 |

The pictograph font is separated so ordinary UI and titles do not load it.
No external requests are made at runtime. This is broad symbol coverage, not
a complete Unicode font or color emoji engine: complex emoji/flag sequences,
unsupported PUA, Braille and other writing systems are intentionally not
claimed. Existing display-only provider prefix normalization remains intact.
