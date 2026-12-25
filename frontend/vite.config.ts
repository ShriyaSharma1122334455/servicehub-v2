import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// Security headers for the website. `npm run preview` serves the built site with
// them, so a policy that breaks the page shows up locally first. In production
// CloudFront's ready-made policy adds the simple ones (docs/deploy-aws.md, Step
// 16) and the Content-Security-Policy is inside the page (cspInPage below). Not used by `npm run dev`: its hot reload needs inline code.
//
// Content-Security-Policy: the browser only runs scripts and loads files from
// our own address (plus avatar images from ui-avatars.com, and Google's map in
// a frame, which can't reach our page). If someone manages
// to inject a <script> into a page, the browser refuses to run it.
export const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://ui-avatars.com",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src https://www.google.com",   // the map on the service page
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

const securityHeaders = {
  'Content-Security-Policy': contentSecurityPolicy,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
}

// Our CloudFront plan can't send a custom Content-Security-Policy header, so the
// build writes the policy into index.html. Browsers enforce it the same way,
// except frame-ancestors, which only works as a header (X-Frame-Options covers it).
const cspInPage: Plugin = {
  name: 'csp-in-page',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: contentSecurityPolicy.split('; ').filter((d) => !d.startsWith('frame-ancestors')).join('; '),
    },
    injectTo: 'head-prepend',   // before any script, or it wouldn't apply to it
  }],
}

// A built site always finds the API on its own address, like production. Without
// this, a local build picks up VITE_API_BASE_URL=http://localhost:3000 from
// .env, and the policy above then blocks every API call in `npm run preview`.
// (A value set in the shell or the Dockerfile still wins.)
if (process.argv.includes('build')) process.env.VITE_API_BASE_URL ??= ''

export default defineConfig({
  plugins: [react(), cspInPage],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  preview: {
    headers: securityHeaders,
    // The API on its usual dev port, so the previewed site can use it with
    // connect-src 'self' (in production CloudFront does this routing).
    // Origin is dropped: through the proxy the site and API share one address,
    // like production, so the API treats it as same-site (its CORS allowlist
    // only lists the dev server, http://localhost:5173).
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => proxyReq.removeHeader('origin'))
        },
      },
    },
  },
})
