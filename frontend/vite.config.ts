import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// Security headers for the website. In production CloudFront adds them
// (docs/deploy-aws.md, Step 16: copy these values there). `npm run preview`
// serves the built site with them too, so a policy that breaks the page shows
// up locally first. Not used by `npm run dev`: its hot reload needs inline code.
//
// Content-Security-Policy: the browser only runs scripts and loads files from
// our own address (plus avatar images from ui-avatars.com). If someone manages
// to inject a <script> into a page, the browser refuses to run it.
export const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://ui-avatars.com",
  "font-src 'self' data:",
  "connect-src 'self'",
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

// A built site always finds the API on its own address, like production. Without
// this, a local build picks up VITE_API_BASE_URL=http://localhost:3000 from
// .env, and the policy above then blocks every API call in `npm run preview`.
// (A value set in the shell or the Dockerfile still wins.)
if (process.argv.includes('build')) process.env.VITE_API_BASE_URL ??= ''

export default defineConfig({
  plugins: [react()],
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
