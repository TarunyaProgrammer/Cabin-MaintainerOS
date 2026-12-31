const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

// Every grey family used in the app resolves to one neutral scale, defined in src/index.css.
const neutral = {
  50: token('n-50'),
  55: token('n-50'),
  100: token('n-100'),
  150: token('n-150'),
  200: token('n-200'),
  250: token('n-250'),
  300: token('n-300'),
  400: token('n-400'),
  450: token('n-400'),
  500: token('n-500'),
  600: token('n-600'),
  650: token('n-650'),
  700: token('n-700'),
  800: token('n-800'),
  850: token('n-850'),
  900: token('n-900'),
  950: token('ink'),
};

// Status colours. Only "failed" and "needs attention" have a hue; success is neutral.
const status = (name) => ({
  50: token(`${name}-soft`),
  100: token(`${name}-line`),
  200: token(`${name}-line`),
  250: token(`${name}-line`),
  300: token(`${name}-line`),
  500: token(name),
  600: token(name),
  700: token(name),
  800: token(name),
  900: token(name),
});

const sans = ['"Helvetica Neue"', 'Helvetica', 'Inter', 'Arial', 'sans-serif'];

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    // "wide": the sidebar shows labels from here on; below it is an icon rail.
    screens: { sm: '640px', md: '768px', lg: '1024px', wide: '1100px', xl: '1280px', '2xl': '1536px' },
    extend: {
      colors: {
        ink: token('ink'),
        onInk: token('on-ink'),
        onInkMuted: token('on-ink-muted'),
        canvas: token('canvas'),
        surface: token('surface'),
        line: token('n-200'),
        slate: neutral,
        zinc: neutral,
        gray: neutral,
        emerald: neutral,
        indigo: neutral,
        green: neutral,
        rose: status('danger'),
        red: status('danger'),
        amber: status('attention'),
        orange: status('attention'),

        // Names from the first design, kept for screens that still use them.
        appBg: token('canvas'),
        appSurface: token('surface'),
        appBorder: token('n-150'),
        brandGreen: token('ink'),
        brandGreenHover: token('n-700'),
        brandGreenLight: token('n-100'),
        brandOrange: token('attention'),
        brandOrangeLight: token('attention-soft'),
      },
      fontFamily: { sans },
      fontSize: {
        xs: ['12px', '1.5'],
        sm: ['14px', '1.45'],
      },
      // The type is light and quiet: nothing is heavier than medium.
      fontWeight: { semibold: '500', bold: '500', extrabold: '500' },
      spacing: { 4.5: '1.125rem' },
      borderRadius: { panel: '30px' },
    },
  },
  plugins: [],
}
