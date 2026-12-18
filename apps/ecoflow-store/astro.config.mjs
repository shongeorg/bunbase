import { defineConfig } from "astro/config";
import node from "@astrojs/node";

const API_TARGET = process.env.BUNBASE_API_URL ?? "http://localhost:3000";

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  server: {
    host: true,
    port: 4321,
  },
  vite: {
    server: {
      proxy: {
        "/v1": { target: API_TARGET, changeOrigin: true, ws: true },
        "/health": { target: API_TARGET, changeOrigin: true },
      },
    },
  },
});
