import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react-swc'

// Rewrites named lucide-react imports into per-icon imports so the barrel file is not bundled.
// Build only: the dev dependency scanner reads the original source and pre-bundles the
// barrel, so in dev every per-icon import would look like a newly found dependency and make
// Vite re-optimize and reload the page (a cold start took about a minute to settle).
function lucideOptimize() {
  return {
    name: 'optimize-lucide',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('node_modules')) return;
      if (!code.includes('lucide-react')) return;
      
      return code.replace(/import\s+\{([^}]+)\}\s+from\s+['"]lucide-react['"]/g, (match, imports) => {
        const names = imports.split(',').map(n => n.trim()).filter(Boolean);
        return names.map(name => {
          let importName = name;
          let localName = name;
          if (name.includes(' as ')) {
            [importName, localName] = name.split(' as ').map(n => n.trim());
          }
          let baseName = importName;
          if (baseName.endsWith('Icon') && baseName !== 'Icon') {
            baseName = baseName.replace(/Icon$/, '');
          }
          const kebabName = baseName.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').replace(/([a-zA-Z])([0-9])/g, '$1-$2').toLowerCase();
          return `import ${localName} from 'lucide-react/icons/${kebabName}';`;
        }).join('\n');
      });
    }
  };
}

const frontendDir = path.dirname(fileURLToPath(import.meta.url))
const publicDir = path.join(frontendDir, 'public')

// Flask backend that the dev and preview servers forward API traffic to. Override
// with VITE_DEV_API (shell variable or frontend/.env, see .env.example).
const API = loadEnv('development', frontendDir, 'VITE_').VITE_DEV_API || 'http://localhost:8000'

// A production build ships frontend/public, while Flask serves its own frontend/static.
// Where both hold a /static file, let the public/ copy win so dev and preview show what
// production shows; everything else (achievement badges, project templates, ...) still
// comes from the backend. Returning a URL makes Vite serve it instead of proxying.
const servePublicFirst = (req) => {
  try {
    const file = path.join(publicDir, decodeURIComponent(req.url.split('?')[0]))
    if (file.startsWith(publicDir + path.sep) && fs.statSync(file).isFile()) return req.url
  } catch {
    // Not in public/ (or a malformed URL): let the backend answer.
  }
}

// Vite matches a plain proxy key by string prefix, so '/user' would also capture the SPA
// path '/users' and send it to Flask. A key starting with ^ is a regular expression: match
// the prefix only as a whole path segment ('/user', '/user/...', '/user?...').
const prefix = (name) => `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/|\\?|$)`

// Printed student cards and QR codes link to /user/profile/:slug, which is both a backend API
// path and an SPA route (it redirects to /profile/:slug). A browser navigation asks for HTML
// and must get the app, also on refresh; the API call for the same path asks for JSON and is
// still proxied. Returning a URL makes Vite serve it instead of proxying.
const serveProfileLinkAsPage = (req) => {
  if (req.url.startsWith('/user/profile/') && req.headers.accept?.includes('text/html')) return req.url
}

// Flask sees every proxied request come from this machine, so xfwd passes the caller's own
// address on (X-Forwarded-For) and /api/dev-login can refuse other machines. Every entry needs
// it: the prefix a URL matches does not decide which backend route the request ends up at.
const backend = { target: API, changeOrigin: true, xfwd: true }

// Only prefixes the frontend requests belong here. Everything under /api (admin,
// achievements, dev-login, project-templates, session, ...) is already covered by '/api'.
const proxy = {
  [prefix('/api')]: backend,
  [prefix('/message')]: backend,
  [prefix('/user')]: { target: API, xfwd: true, bypass: serveProfileLinkAsPage },
  [prefix('/challenge')]: backend,
  [prefix('/duck_trade')]: backend,
  [prefix('/notes')]: backend,
  [prefix('/static')]: { ...backend, bypass: servePublicFirst },
  [prefix('/socket.io')]: { ...backend, ws: true },
}

export default defineConfig({
  plugins: [react(), lucideOptimize()],
  build: {
    // Vite 7 raised the default target to chrome107/firefox104/safari16, which stops the build from lowering
    // native private fields and `??=` and so raises the minimum browser version of every page. These are
    // the targets Vite 5 built for, which this app shipped with: raising the floor should be a decision.
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
    // vendor-three (about 690 kB, loaded only by the 3D viewer) is the largest expected chunk; a chunk
    // over this limit is a regression, most likely in the eagerly loaded ones.
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      output: {
        // Split heavy vendor libs into separate cached chunks.
        // Each chunk is independently cached — an app code change no longer
        // busts the MUI / react-admin / chart.js cache in the browser.
        //
        // A group also takes the dependencies of its modules that no earlier group
        // has claimed, so the order matters: vendor-react, the one chunk the app
        // shell loads eagerly, comes first. Vite 8's manualChunks does not rank
        // groups like this and left every page importing the MUI and chart stacks.
        codeSplitting: {
          groups: [
            { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|@tanstack)[\\/]/ },
            { name: 'vendor-mui', test: /node_modules[\\/](@mui|@emotion)[\\/]/ },
            { name: 'vendor-charts', test: /node_modules[\\/](chart\.js|react-chartjs-2|@kurkle)[\\/]/ },
            { name: 'vendor-react-admin', test: /node_modules[\\/](react-admin|ra-[a-z0-9-]+)[\\/]/ },
            { name: 'vendor-emoji', test: /node_modules[\\/]emoji-picker-react[\\/]/ },
            // Both are loaded with dynamic imports by the project viewers (3D models, source
            // files) and must never land in the eagerly loaded chunks.
            { name: 'vendor-three', test: /node_modules[\\/]three[\\/]/ },
            { name: 'vendor-hljs', test: /node_modules[\\/]highlight\.js[\\/]/ },
          ],
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'happy-dom',
    setupFiles: './src/test/setup.js',
    exclude: ['node_modules', 'dist', 'tests-e2e/**'],
    coverage: {
      provider: 'v8',
      // Vitest 4 only reports files a test loaded unless told where the sources are, so an
      // untested file would drop out of the totals instead of counting against them.
      include: ['src/**/*.{js,jsx}'],
      exclude: [
        'node_modules/**',
        'dist/**',
        'tests-e2e/**',
        'tests/**',
        'static/**',
        'coverage/**',
        'src/test/**',
        '**/*.config.*',
        'src/main.jsx',
        'src/pages/Error/ServerOffline.jsx',
        // three.js needs WebGL, which happy-dom lacks; its tests run against stand-ins instead.
        'src/components/common/modelViewerEngine.js',
        'src/pages/General/CourseLevelBreakdown.jsx',
        'src/pages/General/Landing.jsx',
        'src/pages/General/LandingDesktop.jsx',
        'src/pages/General/LandingMobile.jsx',
        'src/hooks/useViewport.js',
      ],
      // About two points under what the suite measured on 2026-10-28 (lines 87.3-87.5,
      // statements 85.3-85.5, branches 80.4-80.5, functions 81.4-82.0 across two runs), so a
      // real drop fails the build and run-to-run noise does not.
      // Raise these when the measured numbers go up; do not lower them to land a change.
      thresholds: {
        lines: 85,
        statements: 83,
        branches: 78,
        functions: 79,
      },
    },
  },
  server: { proxy },
  // `vite preview` serves the production build (port 4173) and needs the same backend routes.
  preview: { proxy },
})
