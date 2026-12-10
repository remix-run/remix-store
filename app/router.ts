import { Renderer } from "remix/middleware/render";
import { createElement, type RemixNode } from "remix/component";
import {
  createMiddleware,
  createRouter,
  type Middleware,
  type RouterContext,
} from "remix/router";

import {
  createRootController,
  type RootControllerOptions,
} from "./actions/controller.tsx";
import collectionsController from "./actions/collections/controller.tsx";
import policiesController from "./actions/policies/controller.tsx";
import productsController from "./actions/products/controller.tsx";
import seoController from "./actions/seo/controller.ts";
import {
  createSubscribeController,
  type SubscribeControllerOptions,
} from "./actions/subscribe/controller.tsx";
import { ErrorPage, NotFoundPage } from "./actions/pages.tsx";
import { csp, type CspOptions } from "./middleware/csp.ts";
import { market } from "./middleware/market.tsx";
import { render } from "./middleware/render.tsx";
import { storefront, type StorefrontOptions } from "./middleware/storefront.ts";
import { routes } from "./routes.ts";
import { fetchWithRuntime, type Runtime } from "./runtime.ts";

export interface AppOptions {
  csp?: CspOptions;
  platform?: readonly Middleware[];
  renderer: ReturnType<typeof render>;
  storefront?: StorefrontOptions;
  subscribe?: SubscribeControllerOptions;
  seasonalSnow?: RootControllerOptions;
}

function createAppMiddleware(options: AppOptions) {
  return createMiddleware(
    securityHeaders(),
    ...(options.platform ?? []),
    // The renderer reads the nonce when it is installed, so CSP runs first.
    csp(options.csp),
    // Shell render failures reject in the renderer, so the boundary wraps it.
    errorPages(options.renderer),
    ...options.renderer,
    market(),
    storefront(options.storefront),
  );
}

function securityHeaders(): Middleware {
  return async (context, next) => {
    let response = await next();
    let isHttps = context.url.protocol === "https:";
    let apply = (headers: Headers) => {
      if (!headers.has("X-Content-Type-Options")) {
        headers.set("X-Content-Type-Options", "nosniff");
      }
      if (!headers.has("X-Frame-Options")) {
        headers.set("X-Frame-Options", "DENY");
      }
      if (!headers.has("Referrer-Policy")) {
        headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
      }
      if (isHttps && !headers.has("Strict-Transport-Security")) {
        headers.set(
          "Strict-Transport-Security",
          "max-age=31536000; includeSubDomains",
        );
      }
    };

    try {
      apply(response.headers);
      return response;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      let mutable = new Response(response.body, response);
      apply(mutable.headers);
      return mutable;
    }
  };
}

function errorPages(renderer: AppOptions["renderer"]): Middleware {
  return async (context, next) => {
    try {
      return await next();
    } catch (error) {
      if (
        context.request.signal.aborted &&
        error === context.request.signal.reason
      )
        throw error;
      console.error(error);
      // Render through the renderer middleware again so it still awaits the
      // error page's shell; if that fails too, the runtime boundary's plain
      // 500 takes over.
      let renderErrorPage = renderer.reduceRight<() => Promise<Response>>(
        (renderNext, middleware) => async () => middleware(context, renderNext),
        async () => {
          // SAFETY: The renderer middleware above installs the UI renderer;
          // Remix's generic Renderer key erases its input type.
          let renderPage = context.get(Renderer) as Renderer<RemixNode>;
          return renderPage(createElement(ErrorPage, {}), { status: 500 });
        },
      );
      return renderErrorPage();
    }
  };
}

function createAppRouter(options: AppOptions) {
  return createRouter({
    middleware: createAppMiddleware(options),
    defaultHandler(context) {
      if (context.method !== "GET") {
        return new Response(`Not Found: ${context.url.pathname}`, {
          status: 404,
        });
      }
      return context.render(createElement(NotFoundPage, {}), { status: 404 });
    },
  });
}

type AppContext = RouterContext<ReturnType<typeof createAppRouter>>;

declare module "remix" {
  interface RouterTypes {
    context: AppContext;
  }
}

export function createApp(options: AppOptions) {
  let router = createAppRouter(options);

  router.map(routes, createRootController(options.seasonalSnow));
  router.map(routes.collections, collectionsController);
  router.map(routes.policies, policiesController);
  router.map(routes.products, productsController);
  router.map(routes.seo, seoController);
  router.map(routes.subscribe, createSubscribeController(options.subscribe));

  return {
    fetch(request: Request, runtime: Runtime = {}) {
      return fetchWithRuntime(request, runtime, () => router.fetch(request));
    },
  };
}
