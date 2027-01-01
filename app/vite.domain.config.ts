import { defineConfig } from "vite";
import { iconLibrary } from "./icon-library.ts";

/** Bundles the plan logic for the server, so the MCP tools use the same rules as the editor. */
export default defineConfig({
  plugins: [iconLibrary()],
  publicDir: false,
  build: {
    lib: { entry: "src/lib/domain/server.ts", formats: ["es"], fileName: "domain" },
    outDir: "dist-domain",
    target: "es2022",
    minify: false,
  },
});
