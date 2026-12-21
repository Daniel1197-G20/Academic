import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: process.cwd(),
  plugins: [react()],
  resolve: {
    alias: [
      { find: /\/src\/context\/BillingContext(?:\.jsx)?$/, replacement: `${process.cwd()}/src/nexa-review-mocks.js` },
      { find: /\/src\/services\/api\/client(?:\.js)?$/, replacement: `${process.cwd()}/src/nexa-review-mocks.js` },
      { find: /\/src\/lib\/sync\/syncEngine(?:\.js)?$/, replacement: `${process.cwd()}/src/nexa-review-mocks.js` },
    ],
  },
  server: { host: '127.0.0.1', port: 4179, strictPort: true },
});
