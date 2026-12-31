import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Development only: the page talks to its own origin and Vite forwards to the game server.
// In production the game server serves this build itself, or VITE_SERVER_URL points at it.
const target = `http://localhost:${process.env.SERVER_PORT || 3001}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1600 },
  server: {
    port: Number(process.env.CLIENT_PORT || 5173),
    host: true,
    proxy: {
      '/socket.io': { target, ws: true },
      '/api': { target },
      '/healthz': { target },
    },
  },
});
