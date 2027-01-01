import typography from '@tailwindcss/typography';

/**
 * "On air" tokens. Surfaces are the app's own slate, the accent is the app's
 * own blue, so a screenshot and the page around it read as one screen.
 * Text uses 50–400 only (400 is the dimmest step that keeps 4.5:1 on every
 * surface up to 800); 500 and darker are fills.
 *
 * @type {import('tailwindcss').Config}
 */
export default {
  content: ['./src/**/*.{astro,html,js,jsx,md,mdx,ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        surface: {
          950: '#0b1018',
          900: '#111621',
          850: '#161b26',
          800: '#1e2330',
          700: '#272e40',
          600: '#38415a',
          500: '#566079',
          400: '#8f98ae',
          300: '#a1aabd',
          200: '#c3cad9',
          100: '#d9dfeb',
          50: '#e6eaf2',
        },
        accent: {
          950: '#071225',
          900: '#12264a',
          800: '#1d3c72',
          700: '#2f5da6',
          600: '#5489dc',
          500: '#78adff',
          400: '#92bdff',
          300: '#abccff',
          200: '#c8deff',
          100: '#e0ecff',
          50: '#f0f6ff',
        },
        /** Ident colour of the channel an element belongs to; set with `--ch`. */
        ch: 'var(--ch)',
        live: '#ff6b6b',
        gold: '#ffcf5c',
        violet: '#a99bff',
        warm: '#ff8a5c',
      },
      fontFamily: {
        display: ['"Archivo Variable"', 'Archivo', 'system-ui', 'sans-serif'],
        body: ['"Atkinson Hyperlegible Next Variable"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'monospace'],
      },
      fontSize: {
        '5xl': ['3rem', { lineHeight: '1' }],
        '6xl': ['3.75rem', { lineHeight: '0.98' }],
        '7xl': ['4.5rem', { lineHeight: '0.96' }],
        '8xl': ['5.5rem', { lineHeight: '0.94' }],
      },
      typography: {
        DEFAULT: { css: { maxWidth: '68ch' } },
      },
    },
  },
  plugins: [typography],
};
