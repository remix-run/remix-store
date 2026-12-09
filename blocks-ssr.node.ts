import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

import { compileRemixBlocks } from "remix/component/compiler";

registerHooks({
  load(url, context, nextLoad) {
    let result = nextLoad(url, context);
    if (!url.startsWith("file:") || typeof result.source !== "string") {
      return result;
    }
    let filename = fileURLToPath(url);
    if (
      filename.includes("/node_modules/") ||
      (!filename.endsWith(".tsx") && !filename.endsWith(".jsx"))
    ) {
      return result;
    }
    let compiled = compileRemixBlocks(result.source, {
      filename: filename.replace(/\.[tj]sx$/, ".js"),
      target: "server",
      runtimeImport: "remix/component/ssr-runtime",
    });
    return compiled.changed ? { ...result, source: compiled.code } : result;
  },
});
