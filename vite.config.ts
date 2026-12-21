import { defineConfig } from 'vite';

export default defineConfig({
  // Relative, so one build runs at the root of a site and under a portal's path: the server writes the address in
  // (server/page.ts).
  base: './',
  build: {
    // The office and the reservation board's own page (served at /reservations).
    rollupOptions: { input: { index: 'index.html', reservations: 'reservations.html' } },
  },
  server: {
    proxy: {
      '/ws': { target: 'ws://localhost:3001', ws: true },
      '/sprites': 'http://localhost:3001',
      '/objects': 'http://localhost:3001',
      '/quake': 'http://localhost:3001',
      '/api': 'http://localhost:3001',
      '/auth': 'http://localhost:3001',
    },
  },
});
