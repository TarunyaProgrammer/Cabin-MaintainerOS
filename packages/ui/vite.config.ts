import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const contentSecurityPolicy = (dev: boolean): string =>
  [
    "default-src 'none'",
    `script-src 'self'${dev ? " 'unsafe-inline'" : ''}`,
    `style-src 'self' https://fonts.googleapis.com${dev ? " 'unsafe-inline'" : ''}`,
    'font-src https://fonts.gstatic.com',
    'img-src https://avatars.githubusercontent.com',
    `connect-src ${dev ? "'self' ws://localhost:*" : "'none'"}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

// The dev server needs an inline refresh preamble, injected styles and a websocket; the build does not.
const cspPlugin = (): Plugin => ({
  name: 'cabin-csp',
  transformIndexHtml: (_html, ctx) => [
    {
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: contentSecurityPolicy(Boolean(ctx.server)),
      },
      injectTo: 'head-prepend',
    },
  ],
});

export default defineConfig({
  // Production is loaded over file://, where absolute asset paths do not resolve.
  base: './',
  plugins: [react(), cspPlugin()],
  server: {
    port: 5173,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
