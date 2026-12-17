import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const MARKDOWN_EXACT_PACKAGES = new Set([
  'react-markdown',
  'remark-gfm',
  'property-information',
  'unified',
  'bail',
  'trough',
  'zwitch',
  'ccount',
  'character-entities',
  'character-entities-html4',
  'character-entities-legacy',
  'character-reference-invalid',
  'comma-separated-tokens',
  'decode-named-character-reference',
  'devlop',
  'escape-string-regexp',
  'estree-util-is-identifier-name',
  'html-url-attributes',
  'is-plain-obj',
  'longest-streak',
  'markdown-table',
  'parse-entities',
  'space-separated-tokens',
  'stringify-entities',
  'trim-lines',
]);

const MARKDOWN_PREFIXES = [
  'remark-',
  'rehype-',
  'micromark',
  'mdast-',
  'unist-',
  'hast-',
  'vfile',
];

function getNodeModulePackageName(id: string): string | null {
  const normalized = id.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/node_modules/');
  if (idx === -1) return null;
  const rest = normalized.slice(idx + '/node_modules/'.length);
  const parts = rest.split('/');
  if (parts[0]?.startsWith('@') && parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0] ?? null;
}

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const pkg = getNodeModulePackageName(id);
          if (!pkg) return undefined;

          if (
            pkg === 'react' ||
            pkg === 'react-dom' ||
            pkg === 'scheduler' ||
            pkg === 'react-router' ||
            pkg === 'react-router-dom'
          ) {
            return 'vendor-react';
          }

          if (pkg.startsWith('@tanstack/')) {
            return 'vendor-query';
          }

          if (pkg === 'lucide-react') {
            return 'vendor-icons';
          }

          if (
            MARKDOWN_EXACT_PACKAGES.has(pkg) ||
            MARKDOWN_PREFIXES.some((prefix) => pkg.startsWith(prefix))
          ) {
            return 'vendor-markdown';
          }

          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});
