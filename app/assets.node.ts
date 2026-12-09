import { fileURLToPath } from "node:url";

import { createAssetServer, type ModuleLoader } from "remix/assets";
import { compileRemixBlocks } from "remix/component/compiler";

import { browserBoundary } from "./assets.ts";

const remixBlocksLoader: ModuleLoader = (url, context, nextLoad) => {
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
    target: "client",
    runtimeImport: "remix/component/block-runtime",
  });
  return compiled.changed ? { ...result, source: compiled.code } : result;
};

const nodeEnv = process.env.NODE_ENV ?? "development";
const isDevelopment = nodeEnv === "development";
const isProduction = nodeEnv === "production";
const isHmr = Boolean(isDevelopment && process.env.REMIX_NODE_HMR);

const assetServerOptions: Parameters<typeof createAssetServer>[0] = {
  basePath: "/assets",
  mounts: {
    app: "app",
    node_modules: "node_modules",
  },
  ...browserBoundary,
  files: { extensions: [".woff2"] },
  sourceMaps: isDevelopment ? "external" : undefined,
  minify: !isDevelopment,
  watch: isDevelopment
    ? { ignore: ["dist/**", "node_modules/**", "test-results/**"] }
    : false,
  // Content fingerprints need files that stay put, so only production uses them.
  fingerprint: isProduction,
  hmr: isHmr
    ? {
        channel: async () =>
          (await import("remix/node-hmr/runtime")).createBrowserHmrChannel(),
        moduleImporter: "remix/multiple-import-maps-polyfill",
      }
    : undefined,
  scripts: {
    define: {
      "process.env.NODE_ENV": JSON.stringify(nodeEnv),
    },
    loaders: [
      ...(isHmr
        ? [(await import("remix/component-hmr/assets")).componentHmr()]
        : []),
      remixBlocksLoader,
    ],
  },
};
export const assets = createAssetServer(assetServerOptions);
