import {
  initializeShopifyScripts,
  trackCartAnalytics,
} from "@shopify/hydrogen";
import {
  detectMultipleImportMapSupport,
  importModule,
  preloadShim,
} from "remix/multiple-import-maps-polyfill";
import {
  defaultPrefetch,
  defaultResolveFrame,
  navigate as remixNavigate,
  run,
} from "remix/component";

import {
  createPageViewPublisher,
  publishPageViewsOnNavigation,
} from "../../assets/public/analytics.tsx";
import { getBrowserCartStore } from "../../assets/public/cart-store.ts";
import { configureOpenCartAction } from "../../assets/public/cart.tsx";
import {
  clearFrameError,
  recordFrameError,
} from "../../assets/public/frame-errors.ts";
import { prefetchImages } from "../../assets/public/prefetch-images.ts";
import type { MarketPathPrefix } from "../../lib/public/market.ts";
import { routeTemplates } from "../../lib/public/route-templates.ts";

let app = run({
  async loadModule(moduleUrl, exportName) {
    let module = await importModule(moduleUrl);
    let component = module[exportName];
    if (typeof component !== "function") {
      throw new Error(`Unknown component: ${moduleUrl}#${exportName}`);
    }
    return component;
  },
  async processClientEntryPreloads(preloads) {
    if (await detectMultipleImportMapSupport()) return preloads;

    preloadShim(preloads);
    return [];
  },
  async resolveFrame(src, options) {
    clearFrameError(src);
    try {
      return await defaultResolveFrame(src, options);
    } catch (error) {
      if (!options?.signal?.aborted) {
        recordFrameError(src);
      }
      throw error;
    }
  },
  prefetch(src, options) {
    return defaultPrefetch(src, options, {
      async processFrame(prefetchReferences, { fragment, signal }) {
        await Promise.all([
          prefetchReferences(),
          prefetchImages(fragment, signal),
        ]);
      },
    });
  },
});

if (import.meta.hot) {
  import.meta.hot.on("server:update", async () => {
    try {
      await app.ready();
      await app.frames.top.reload();
    } catch (error) {
      console.error(
        "Error reloading the top frame after a server update:",
        error,
      );
    }
  });
}

app.addEventListener("error", (event) => {
  console.error("Remix component error:", event.error);
});

let publishPageViewed = createPageViewPublisher();
publishPageViewsOnNavigation(publishPageViewed);

await Promise.all([
  app.ready(),
  initializeShopifyScripts({
    routes: routeTemplates,
    navigate(url) {
      remixNavigate(url);
    },
  }),
]);

publishPageViewed();
let pathPrefix = marketPathPrefix(
  document.documentElement.dataset.marketPrefix,
);
let cartStore = getBrowserCartStore(undefined, pathPrefix);
if (cartStore) trackCartAnalytics(cartStore);
configureOpenCartAction();

function marketPathPrefix(value: string | undefined): MarketPathPrefix {
  return value === "/en-ca" ? value : "";
}
