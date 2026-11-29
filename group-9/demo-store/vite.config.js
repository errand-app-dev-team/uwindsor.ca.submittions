import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174, // the main Aerrand frontend uses 5173
    // The shop only talks to its own server, never to Aerrand directly.
    proxy: { "/store-api": "http://localhost:4000" },
  },
});
