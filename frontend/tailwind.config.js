/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          '-apple-system',
          'BlinkMacSystemFont',
          'system-ui',
          'sans-serif',
        ],
        mono: [
          '"SF Mono"',
          '"JetBrains Mono"',
          'ui-monospace',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
      colors: {
        canvas: 'rgb(var(--layer-canvas) / <alpha-value>)',
        rail: 'rgb(var(--layer-rail) / <alpha-value>)',
        surface: 'rgb(var(--layer-card) / <alpha-value>)',
        elevated: 'rgb(var(--fill-muted) / <alpha-value>)',
        ink: 'rgb(var(--foreground) / <alpha-value>)',
        muted: 'rgb(var(--foreground-muted) / <alpha-value>)',
        line: 'var(--border-line)',
        selected: 'rgb(var(--selected) / <alpha-value>)',
        'selected-ink': 'rgb(var(--selected-foreground) / <alpha-value>)',
        accent: 'rgb(var(--accent-blue) / <alpha-value>)',
        'sem-green': 'rgb(var(--semantic-green) / <alpha-value>)',
        'sem-amber': 'rgb(var(--semantic-amber) / <alpha-value>)',
        'sem-red': 'rgb(var(--semantic-red) / <alpha-value>)',
      },
      borderRadius: {
        card: '10px',
      },
    },
  },
  plugins: [],
};
