import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const root = path.dirname(fileURLToPath(import.meta.url));
const exposedEnvironmentKeys = [
  'REACT_APP_API_URL',
  'REACT_APP_VERSION',
  'REACT_APP_FOFP_DEBUG',
  'REACT_APP_CUSTOM_DASHBOARD_ENABLED',
  'PUBLIC_URL',
];

function createSecurityHeaders(apiPort) {
  const apiPorts = [...new Set(['8000', apiPort])];
  const apiOrigins = apiPorts
    .flatMap((port) => [`http://127.0.0.1:${port}`, `http://localhost:${port}`])
    .join(' ');
  const websocketOrigins = apiPorts
    .flatMap((port) => [`ws://127.0.0.1:${port}`, `ws://localhost:${port}`])
    .join(' ');
  // Vite's dev server injects an inline React refresh preamble and uses eval for
  // the module runner. A script-src of 'self' alone blocks that preamble and the
  // page stays blank. style-src must keep 'unsafe-inline' without a nonce: a nonce
  // makes browsers ignore 'unsafe-inline', which blocks Vite's injected styles.
  // These exceptions apply only to the local dev server.
  const devScriptSrc = "'self' 'unsafe-inline' 'unsafe-eval'";
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy':
      'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy':
      `default-src 'self'; script-src ${devScriptSrc}; style-src 'self' 'unsafe-inline'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob: ${apiOrigins}; font-src 'self' data:; connect-src 'self' ${apiOrigins} ${websocketOrigins} ws://127.0.0.1:3000 ws://localhost:3000; frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'`,
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, '');
  const apiUrl = new URL(
    env.REACT_APP_API_URL ||
      process.env.REACT_APP_API_URL ||
      'http://localhost:8000'
  );
  const apiPort =
    apiUrl.port || (apiUrl.protocol === 'https:' ? '443' : '80');
  const define = {
    'process.env.NODE_ENV': JSON.stringify(mode),
    'import.meta.env.VITE_API_BASE_URL': JSON.stringify(
      env.VITE_API_BASE_URL ||
        env.REACT_APP_API_URL ||
        process.env.REACT_APP_API_URL ||
        apiUrl.origin
    ),
  };

  for (const key of exposedEnvironmentKeys) {
    define[`process.env.${key}`] = JSON.stringify(
      env[key] || process.env[key] || ''
    );
  }

  const publicUrl = env.PUBLIC_URL || '';

  return {
    base: publicUrl ? `${publicUrl.replace(/\/+$/, '')}/` : '/',
    plugins: [
      react({
        include: /\.[jt]sx?$/,
        babel: {
          presets: [['@babel/preset-react', { runtime: 'automatic' }]],
        },
      }),
    ],
    define,
    legacy: {
      inconsistentCjsInterop: true,
    },
    optimizeDeps: {
      esbuildOptions: {
        loader: {
          '.js': 'jsx',
        },
      },
    },
    resolve: {
      alias: [
        {
          find: /^sweetalert2$/,
          replacement: path.resolve(root, 'node_modules/sweetalert2/dist/sweetalert2.esm.js'),
        },
        {
          find: 'pdfjs-dist',
          replacement: path.resolve(root, 'node_modules/pdfjs-dist'),
        },
        {
          find: '@mui/system',
          replacement: path.resolve(root, 'node_modules/@mui/material/node_modules/@mui/system'),
        },
      ],
    },
    build: {
      outDir: 'build',
      emptyOutDir: true,
      sourcemap: false,
    },
    server: {
      host: '127.0.0.1',
      port: 3000,
      headers: createSecurityHeaders(apiPort),
    },
  };
});
