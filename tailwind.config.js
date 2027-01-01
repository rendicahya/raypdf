/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{svelte,ts}'],
  darkMode: 'class',
  theme: {
    extend: {},
  },
  plugins: [
    // `touch:` for what a mouse only shows on hover.
    ({ addVariant }) => addVariant('touch', '@media (hover: none)'),
  ],
};
