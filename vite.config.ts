import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": "http://127.0.0.1:7861" } },
  // The app's workers are module workers, and satellite.js 7 carries an optional WASM propagator whose
  // own worker uses top-level await: the default IIFE worker bundle cannot hold it, so the build fails.
  worker: { format: "es" },
});
