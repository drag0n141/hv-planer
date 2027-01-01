import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";

const ID = "virtual:icon-library";

interface Meta {
  name: string;
  aliases: string[];
  tags: string[];
  deprecated: boolean;
}

/**
 * Provides the Material Design Icons as one module: [name, aliases, tags, path][].
 * Deprecated icons (mostly brand logos) are left out, they will disappear from the library.
 */
export function iconLibrary(): Plugin {
  return {
    name: "icon-library",
    resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
    load(id) {
      if (id !== `\0${ID}`) return;
      const file = createRequire(import.meta.url).resolve("@mdi/svg/meta.json");
      const icons = (JSON.parse(readFileSync(file, "utf8")) as Meta[])
        .filter((m) => !m.deprecated)
        .map((m) => {
          const path = / d="([^"]+)"/.exec(readFileSync(join(dirname(file), "svg", `${m.name}.svg`), "utf8"))?.[1];
          if (!path) throw new Error(`Icon ${m.name} has no path`);
          return [m.name, m.aliases.join(" "), m.tags.join(" ").toLowerCase(), path];
        });
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(icons))});`;
    },
  };
}
