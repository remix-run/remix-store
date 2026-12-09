import { oxygen } from "@shopify/mini-oxygen/vite";
import { compileRemixBlocks } from "remix/component/compiler";
import { defineConfig, type Plugin } from "vite";

import { remixOxygen } from "./vite/remix-oxygen.ts";

function remixBlocks(): Plugin {
  return {
    name: "remix-blocks",
    enforce: "pre",
    transform(code, id, options) {
      let filename = id.split("?")[0]!;
      if (
        filename.includes("/node_modules/") ||
        (!filename.endsWith(".tsx") && !filename.endsWith(".jsx"))
      ) {
        return null;
      }
      let target: "client" | "server" = options?.ssr ? "server" : "client";
      let result = compileRemixBlocks(code, {
        filename,
        target,
        runtimeImport:
          target === "server"
            ? "remix/component/ssr-runtime"
            : "remix/component/block-runtime",
      });
      return result.changed ? { code: result.code, map: null } : null;
    },
  };
}

export default defineConfig({
  plugins: [
    remixBlocks(),
    oxygen({ entry: "./app/entry.oxygen.ts" }),
    // The preview package's 2026-10 date is not available in Oxygen yet.
    remixOxygen({ compatibilityDate: "2026-04-01" }),
  ],
});
