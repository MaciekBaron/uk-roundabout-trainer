import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths so the build works from a GitHub Pages subpath (/uk-roundabout-trainer/)
  base: './',
  // Polling keeps HMR working where native file events are unavailable
  server: { watch: { usePolling: true, interval: 300 } },
  // three.js alone is ~550 kB minified
  build: { chunkSizeWarningLimit: 800 },
});
