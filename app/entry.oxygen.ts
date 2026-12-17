import { getDocumentAssets } from "./assets.ts";
import { assets } from "./assets.oxygen.ts";
import { resolveOxygenBuyerIp } from "./buyer-ip.ts";
import { render } from "./middleware/render.tsx";
import { createApp } from "./router.ts";
import { type Env, type ExecutionContext } from "./runtime.ts";

import type { DocumentAssets } from "./ui/document-assets.tsx";

const loadDocumentAssets = async () =>
  getDocumentAssets(assets, await assets.getStylesheets("app/entry.oxygen.ts"));
let cachedDocumentAssets: Promise<DocumentAssets> | undefined;

const app = createApp({
  csp: { development: import.meta.env.DEV },
  renderer: render({
    assets,
    documentAssets: () =>
      import.meta.env.DEV
        ? loadDocumentAssets()
        : (cachedDocumentAssets ??= loadDocumentAssets()),
  }),
});

export default {
  async fetch(
    request: Request,
    env?: Env,
    context?: ExecutionContext,
  ): Promise<Response> {
    let cache = await globalThis.caches?.open("hydrogen");

    return app.fetch(request, {
      buyerIp: resolveOxygenBuyerIp(request),
      cache,
      env,
      waitUntil: context?.waitUntil.bind(context),
    });
  },
};

if (import.meta.hot) import.meta.hot.accept();
