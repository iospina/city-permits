import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Public origin for absolute URLs baked into index.html (canonical, OG).
 * Same resolution as lib/site.ts: SITE_URL, then Vercel's production domain.
 */
function resolveSiteUrl(command: 'build' | 'serve'): string {
  const explicit = process.env.SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProd) return `https://${vercelProd.replace(/\/+$/, '')}`;
  if (command === 'serve') return '';
  throw new Error('SITE_URL must be set for production builds');
}

/**
 * Fills %SITE_URL% in index.html and adds the Google Search Console
 * verification tag when GOOGLE_SITE_VERIFICATION is set. The tag lands on
 * every page: the homepage is static and /parcel/{bbl} is rendered from
 * the built index.html.
 */
function siteMetaPlugin(): Plugin {
  let siteUrl = '';
  return {
    name: 'city-permits-site-meta',
    configResolved(config) {
      siteUrl = resolveSiteUrl(config.command);
    },
    transformIndexHtml: {
      // Before Vite parses asset URLs, which chokes on a raw %SITE_URL%.
      order: 'pre',
      handler(html) {
      const token = process.env.GOOGLE_SITE_VERIFICATION?.trim();
      const gsc = token
        ? `<meta name="google-site-verification" content="${token.replace(/"/g, '&quot;')}" />`
        : '';
      return html
        .replace(/%SITE_URL%/g, siteUrl)
        .replace('<!-- google-site-verification -->', gsc);
      },
    },
  };
}

/**
 * The SSR bundle (src/entry-server.tsx) never runs the map: mapbox-gl is only
 * touched inside effects. Stubbing it keeps the browser-only library out of
 * the server bundle.
 */
function stubMapboxForSsr(): Plugin {
  const id = '\0mapbox-gl-ssr-stub';
  return {
    name: 'city-permits-stub-mapbox-ssr',
    enforce: 'pre',
    resolveId(source, _importer, options) {
      if (options?.ssr && source === 'mapbox-gl') return id;
      return null;
    },
    load(loadId) {
      if (loadId === id) return 'export default {};';
      return null;
    },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react(), siteMetaPlugin(), stubMapboxForSsr()],
  build: {
    // public/ belongs to the client build only.
    copyPublicDir: !isSsrBuild,
  },
  ssr: {
    // Bundle every dependency into dist-server/entry-server.js so the
    // render-parcel function needs no extra node_modules at runtime.
    noExternal: true,
  },
}));
