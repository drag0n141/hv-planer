import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vitest/config";
import { iconLibrary } from "./icon-library.ts";

export default defineConfig({
  base: "/",
  plugins: [svelte(), iconLibrary()],
  server: {
    proxy: {
      "/api": "http://localhost:8080",
      "/login": "http://localhost:8080",
    },
  },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
