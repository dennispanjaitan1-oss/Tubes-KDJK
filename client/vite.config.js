import { defineConfig } from 'vite';

const target = `http://127.0.0.1:${process.env.NODE_PORT || 3000}`;
export default defineConfig({ server: { proxy: {
  '/api': { target },
  '/socket.io': { target, ws: true }
} } });
