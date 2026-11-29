import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Send API calls to the Django backend, so the browser sees one origin (no CORS needed).
    proxy: {
      '/v1': 'http://127.0.0.1:8000',
    },
  },
});
