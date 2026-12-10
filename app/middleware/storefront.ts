import {
  createShopifyRequestContext,
  createStorefrontClient,
  handleShopifyRedirects,
  handleShopifyRoutes,
  type CacheInstance,
} from "@shopify/hydrogen";
import { SuperHeaders } from "remix/headers";
import { createMultiMatcher } from "remix/route-pattern/match";
import { createContextKey, type Middleware } from "remix/router";
import { redirect } from "remix/response/redirect";

import { cartHandlers, getCartData } from "../data/cart.server.ts";
import { applyDiscountCode } from "../data/discount.server.ts";
import { getStorefrontCache } from "../data/storefront-cache.ts";
import { createRetryingStorefrontFetch } from "../data/storefront-fetch.ts";
import {
  FALLBACK_FOOTER_MENU,
  FALLBACK_NAVIGATION_MENU,
  normalizeStoreDomain,
  queryAnalyticsShop,
  queryShellMenus,
  type AppStorefrontClient,
} from "../data/storefront.ts";
import {
  i18n,
  localizeInternalUrl,
  type ActiveMarket,
} from "../lib/public/market.ts";
import { cacheControl } from "../lib/cache-control.ts";
import { prefersJson } from "../lib/negotiation.ts";
import {
  formatSameOriginRedirectLocation,
  isSafeSameOriginPathname,
  safeSameOriginRedirectUrl,
} from "../lib/redirect.ts";
import { routeTemplates } from "../lib/public/route-templates.ts";
import { routes } from "../routes.ts";
import { getRuntime, type Env } from "../runtime.ts";
import type { ShellData } from "../ui/shell-data.tsx";
import { MarketConfig } from "./market.tsx";

export interface StorefrontOptions {
  cache?: CacheInstance;
  env?: Env;
  fetch?: typeof globalThis.fetch;
}

/** The Storefront part of the page shell: menus, sale, cart, analytics. */
export type StorefrontShellData = Omit<ShellData, "currentPath" | "market">;

export const FALLBACK_SHELL_DATA: StorefrontShellData = {
  analyticsShop: null,
  cartInitialData: { cart: null },
  footerMenu: FALLBACK_FOOTER_MENU,
  navigationMenu: FALLBACK_NAVIGATION_MENU,
  storeWideSale: null,
};

export const StorefrontClient = createContextKey<AppStorefrontClient>();
/**
 * Shell data starts loading before the route runs, so controllers query their
 * own data in parallel instead of after it. The renderer awaits it.
 */
export const ShellDataConfig = createContextKey<Promise<StorefrontShellData>>();
const storefrontProperty = { property: "storefrontClient" } as const;
const shellDataProperty = { property: "shellData" } as const;

export function storefront(options: StorefrontOptions = {}): Middleware<
  readonly [
    {
      key: typeof StorefrontClient;
      value: AppStorefrontClient;
      property: "storefrontClient";
    },
    {
      key: typeof ShellDataConfig;
      value: Promise<StorefrontShellData>;
      property: "shellData";
    },
  ]
> {
  return async (context, next) => {
    // Asset requests are served before any Storefront wiring and never need
    // a Shopify context or cart lookup.
    if (context.url.pathname.startsWith("/assets/")) return next();

    let runtime = getRuntime(context.request);
    let env = { ...runtime.env, ...options.env };

    if (
      !runtime.buyerIp &&
      context.request.method === "POST" &&
      context.url.pathname === routes.subscribe.action.href()
    ) {
      // Subscription abuse controls require an adapter-supplied, trusted IP.
      // Fail closed before Storefront/Admin work, without logging request data.
      let headers = new SuperHeaders({
        cacheControl: cacheControl.privateNoStore,
      });
      let body = {
        error: "Something went wrong. Please try again.",
        success: false,
      };
      if (prefersJson(context.request)) {
        return Response.json(body, { status: 503, headers });
      }
      headers.contentType = "text/html; charset=utf-8";
      return new Response(
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Subscribe unavailable</title></head><body><main><h1>Subscribe</h1><p role="alert">Something went wrong. Please try again.</p></main></body></html>',
        { status: 503, headers },
      );
    }

    let storeDomain = env.PUBLIC_STORE_DOMAIN;
    let storefrontId = env["PUBLIC" + "_STOREFRONT_" + "ID"];

    let privateStorefrontToken = env["PRIVATE" + "_STOREFRONT_" + "API_TOKEN"];
    if (!storeDomain || !privateStorefrontToken) {
      throw new Error(
        "PUBLIC_STORE_DOMAIN and PRIVATE_STOREFRONT_API_TOKEN are required to query Shopify.",
      );
    }

    let buyerIp = runtime.buyerIp;
    if (!buyerIp) {
      throw new Error("The runtime adapter must provide a trusted buyer IP.");
    }

    let activeMarket = context.get(MarketConfig);
    // Hydrogen matches the locale from the original, still-prefixed URL; the
    // market middleware has already redirected or rejected other prefixes.
    let requestContext = createShopifyRequestContext({
      request: context.request,
      i18n,
      buyerIp,
    });
    let storefrontFetch = createRetryingStorefrontFetch({
      fetch: options.fetch,
    });
    let cache = options.cache ?? getStorefrontCache(context.request);
    let storefrontClient = createStorefrontClient({
      type: "private",
      requestContext,
      config: {
        storeDomain,
        storefrontId,
        privateStorefrontToken,
        cache,
        waitUntil: runtime.waitUntil,
        fetch: storefrontFetch,
      },
    });

    context.set(StorefrontClient, storefrontClient, storefrontProperty);
    // Responses that render no page shell keep the fallback.
    let shellData = Promise.resolve(FALLBACK_SHELL_DATA);
    context.set(ShellDataConfig, shellData, shellDataProperty);

    let seoRoute = matchSeoRoute(context.url);
    if (seoRoute) {
      if (seoRoute === routes.seo.robots) {
        shellData = queryAnalyticsShop(
          storefrontClient,
          storefrontId ?? "0",
          normalizeStoreDomain(storeDomain),
        ).then((analyticsShop) => ({ ...FALLBACK_SHELL_DATA, analyticsShop }));
        context.set(ShellDataConfig, shellData, shellDataProperty);
      }
      let [response] = await Promise.all([next(), shellData]);
      return applyResponseHeaders(requestContext, response);
    }

    // Shopify-owned checkout, permalink, AJAX cart, and /api/cart routes must
    // run before the app router. Match them against the prefix-free app path
    // while retaining the active market on the request-scoped client.
    let routingRequest = requestWithUrl(context.request, context.url);
    let restrictedShopifyRoute = isOriginRestrictedShopifyRoute(
      context.url.pathname,
    );
    if (restrictedShopifyRoute) {
      let rejected = rejectDisallowedShopifyApiRequest(
        routingRequest,
        context.url,
      );
      if (rejected) return rejected;
    }

    let shopifyRoute = handleShopifyRoutes({
      request: routingRequest,
      requestContext,
      sessionManager:
        createEphemeralHydrogenRouteSessionManager(routingRequest),
      storefrontClient,
      routeTemplates,
      handlers: [cartHandlers],
      rateLimitHandling: "response",
    });
    if (shopifyRoute) {
      let response = localizeRedirect(
        await shopifyRoute,
        activeMarket,
        context.url,
      );
      if (restrictedShopifyRoute) {
        response = isolateSameOriginApiResponse(response);
      }
      response = hardenResponseCookies(response, context.url);
      return response.headers.has("Cache-Control")
        ? response
        : noStore(response);
    }

    let discount = getDiscountRequest(routingRequest);
    if (discount) {
      let fallback = localizeInternalUrl("/", activeMarket.pathPrefix);
      let location = formatSameOriginRedirectLocation(
        context.url,
        localizeInternalUrl(discount.location, activeMarket.pathPrefix),
        fallback,
      );
      let headers = new SuperHeaders({
        cacheControl: cacheControl.privateNoStore,
      });

      if (discount.code && context.request.method === "GET") {
        try {
          let discountHeaders = await applyDiscountCode(
            context.request,
            storefrontClient,
            discount.code,
          );
          for (let [name, value] of discountHeaders)
            headers.append(name, value);
        } catch (error) {
          if (
            context.request.signal.aborted &&
            error === context.request.signal.reason
          )
            throw error;
          console.error("[hydrogen] Discount application failed");
        }
      }

      return hardenResponseCookies(
        applyResponseHeaders(
          requestContext,
          redirect(location, { status: 303, headers }),
        ),
        context.url,
      );
    }

    // Subscription POSTs need the request-scoped Storefront client for fresh
    // variant verification, and product grid fragments render only cards, so
    // neither needs shell/cart network requests.
    if (
      (context.request.method === "POST" &&
        context.url.pathname === routes.subscribe.action.href()) ||
      isProductGridFragment(context.url)
    ) {
      return applyResponseHeaders(requestContext, await next());
    }

    shellData = Promise.all([
      queryShellMenus(storefrontClient, storeDomain),
      isClientNavigation(context.request)
        ? undefined
        : getCartData(context.request, storefrontClient),
      queryAnalyticsShop(
        storefrontClient,
        storefrontId ?? "0",
        normalizeStoreDomain(storeDomain),
      ),
    ]).then(([shellMenus, cartInitialData, analyticsShop]) => ({
      ...shellMenus,
      cartInitialData,
      analyticsShop,
    }));
    context.set(ShellDataConfig, shellData, shellDataProperty);

    // Apply Shopify's response headers once the route and shell queries finish.
    let [response] = await Promise.all([next(), shellData]);
    if (response.status === 404) {
      response =
        (await handleShopifyRedirects({
          request: routingRequest,
          storefrontClient,
          routeTemplates,
        })) ?? response;
      response = localizeRedirect(response, activeMarket, context.url);
    }
    return hardenResponseCookies(
      applyResponseHeaders(requestContext, noStoreRedirect(response)),
      context.url,
    );
  };
}

/**
 * Requests from Remix's browser runtime. The page that sends them has already
 * hydrated, so client-owned state such as the cart is live in the browser.
 */
export function isClientNavigation(request: Request): boolean {
  return request.headers.get("X-Remix-Frame") === "true";
}

function requestWithUrl(request: Request, url: URL): Request {
  if (request.url === url.href) return request;
  // Share the body: Hydrogen consumes it only when a route matches; otherwise
  // the app controller reads it. Cloning would leave an unread stream branch.
  return new Request(url, request);
}

function localizeRedirect(
  response: Response,
  market: ActiveMarket,
  requestUrl: URL,
): Response {
  if (!market.pathPrefix || response.status < 300 || response.status >= 400) {
    return response;
  }
  let location = response.headers.get("Location");
  if (!location) return response;

  let target: URL;
  try {
    target = new URL(location, requestUrl);
  } catch {
    return response;
  }
  if (target.origin !== requestUrl.origin) return response;

  let fallback = localizeInternalUrl("/", market.pathPrefix);
  let localized = formatSameOriginRedirectLocation(
    requestUrl,
    localizeInternalUrl(
      `${target.pathname}${target.search}${target.hash}`,
      market.pathPrefix,
    ),
    fallback,
  );
  if (localized === location) return response;
  let mutable = new Response(response.body, response);
  mutable.headers.set("Location", localized);
  return mutable;
}

interface DiscountRequest {
  code: string | null;
  location: string;
}

function getDiscountRequest(request: Request): DiscountRequest | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;

  let url = new URL(request.url);
  let discountPath = url.pathname.match(/^\/discount\/([^/]+)\/?$/);
  if (discountPath) {
    let code = decodePathSegment(discountPath[1]!);
    let candidate =
      url.searchParams.get("redirect") ??
      url.searchParams.get("return_to") ??
      "/";
    let target = safeSameOriginRedirectUrl(url, candidate);

    for (let [name, value] of url.searchParams) {
      if (name !== "redirect" && name !== "return_to" && name !== "discount") {
        target.searchParams.append(name, value);
      }
    }

    return {
      code,
      location: formatSameOriginRedirectLocation(url, relativeUrl(target)),
    };
  }

  if (!url.searchParams.has("discount")) return null;
  let code = normalizeDiscountCode(url.searchParams.get("discount"));
  let target = isSafeSameOriginPathname(url.pathname)
    ? new URL(url.href)
    : new URL(`/${url.search}${url.hash}`, url);
  target.searchParams.delete("discount");
  return {
    code,
    location: formatSameOriginRedirectLocation(url, relativeUrl(target)),
  };
}

function decodePathSegment(value: string): string | null {
  try {
    return normalizeDiscountCode(decodeURIComponent(value));
  } catch {
    return null;
  }
}

function normalizeDiscountCode(value: string | null): string | null {
  return value && value.length <= 255 ? value : null;
}

function relativeUrl(url: URL): string {
  return `${url.pathname}${url.search}${url.hash}`;
}

const ORIGIN_RESTRICTED_SHOPIFY_PATHS = [
  /^\/api\/cart$/,
  /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/cart(?:\.(?:js|json)|\/(?:add|update|change|clear)(?:\.(?:js|json))?)$/i,
  /^\/api\/(?:unstable|2\d{3}-\d{2})\/graphql\.json$/,
  /^\/__shopify(?:\/|$)/,
];
const PUBLIC_SHOPIFY_MANIFEST_PATH = "/__shopify/hydrogen/manifest.json";
const CALLBACK_PARAM_RE = /^(?:callback|jsonp)$/i;
const CORS_RESPONSE_HEADERS = [
  "Access-Control-Allow-Origin",
  "Access-Control-Allow-Credentials",
  "Access-Control-Expose-Headers",
  "Access-Control-Allow-Methods",
  "Access-Control-Allow-Headers",
] as const;

function isOriginRestrictedShopifyRoute(pathname: string): boolean {
  if (pathname === PUBLIC_SHOPIFY_MANIFEST_PATH) return false;
  return ORIGIN_RESTRICTED_SHOPIFY_PATHS.some((pattern) =>
    pattern.test(pathname),
  );
}

function rejectDisallowedShopifyApiRequest(
  request: Request,
  url: URL,
): Response | null {
  let headers = new SuperHeaders({
    cacheControl: cacheControl.privateNoStore,
    vary: ["Origin", "Sec-Fetch-Site"],
  });

  for (let key of url.searchParams.keys()) {
    if (CALLBACK_PARAM_RE.test(key)) {
      return Response.json(
        { error: "JSONP requests are not supported" },
        { status: 400, headers },
      );
    }
  }

  let requestOrigin = request.headers.get("Origin");
  if (requestOrigin !== null && requestOrigin !== url.origin) {
    return Response.json(
      { error: "Cross-origin requests are not allowed" },
      { status: 403, headers },
    );
  }

  let fetchSite = request.headers.get("Sec-Fetch-Site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return Response.json(
      { error: "Cross-origin requests are not allowed" },
      { status: 403, headers },
    );
  }

  return null;
}

function isolateSameOriginApiResponse(response: Response): Response {
  let mutable = new Response(response.body, response);
  for (let header of CORS_RESPONSE_HEADERS) {
    mutable.headers.delete(header);
  }
  mutable.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  appendVary(mutable.headers, ["Origin", "Sec-Fetch-Site"]);
  return mutable;
}

function appendVary(headers: Headers, values: readonly string[]): void {
  let existing = new Set(
    (headers.get("Vary") ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );
  for (let value of values) {
    if (!existing.has(value.toLowerCase())) {
      headers.append("Vary", value);
      existing.add(value.toLowerCase());
    }
  }
}

function hardenResponseCookies(response: Response, requestUrl: URL): Response {
  let setCookies = response.headers.getSetCookie();
  if (setCookies.length === 0) return response;

  let updated = setCookies.map((cookie) => hardenSetCookie(cookie, requestUrl));
  if (updated.every((cookie, index) => cookie === setCookies[index])) {
    return response;
  }

  let mutable = new Response(response.body, response);
  mutable.headers.delete("Set-Cookie");
  for (let cookie of updated) mutable.headers.append("Set-Cookie", cookie);
  return mutable;
}

function hardenSetCookie(cookie: string, requestUrl: URL): string {
  let parts = cookie
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return cookie;
  let [nameValue, ...attributes] = parts;
  let separator = nameValue!.indexOf("=");
  let name = (separator >= 0 ? nameValue!.slice(0, separator) : nameValue!)
    .trim()
    .toLowerCase();
  let isExpiring = attributes.some((attr) => /^max-age=0$/i.test(attr));
  let isCart = name === "cart";

  let filtered = attributes.filter((attr) => {
    if (/^domain=/i.test(attr)) return !isCart && isExpiring;
    return true;
  });

  if (isCart) {
    if (!filtered.some((attr) => /^httponly$/i.test(attr))) {
      filtered.push("HttpOnly");
    }
    if (!filtered.some((attr) => /^samesite=/i.test(attr))) {
      filtered.push("SameSite=Lax");
    }
    if (
      requestUrl.protocol === "https:" &&
      !filtered.some((attr) => /^secure$/i.test(attr))
    ) {
      filtered.push("Secure");
    }
  }

  return [nameValue!, ...filtered].join("; ");
}

function noStoreRedirect(response: Response): Response {
  return response.status >= 300 && response.status < 400
    ? noStore(response)
    : response;
}

function noStore(response: Response): Response {
  // Copying the headers also covers responses whose headers are immutable.
  let headers = new SuperHeaders(response.headers);
  headers.cacheControl = cacheControl.privateNoStore;
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

type SeoRoute = (typeof routes.seo)[keyof typeof routes.seo];

const seoRouteMatcher = createMultiMatcher<SeoRoute>();
for (let route of Object.values(routes.seo)) {
  seoRouteMatcher.add(route.pattern, route);
}

function matchSeoRoute(url: URL): SeoRoute | null {
  return seoRouteMatcher.match(url)?.data ?? null;
}

const productGridFragmentMatcher = createMultiMatcher<true>();
productGridFragmentMatcher.add(routes.collections.products.pattern, true);

function isProductGridFragment(url: URL): boolean {
  return productGridFragmentMatcher.match(url) != null;
}

type EphemeralHydrogenRouteSessionManager = Parameters<
  typeof handleShopifyRoutes
>[0]["sessionManager"];
type EphemeralSessionItem = Parameters<
  EphemeralHydrogenRouteSessionManager["setSessionItem"]
>[1];

/**
 * Request-local scratch state required by Hydrogen compatibility routes.
 * Values never survive the request and are never committed to a cookie. This
 * is not a durable session boundary and is unsafe for Customer Account API
 * authentication, OAuth state/PKCE/nonces, or any cross-request state.
 */
function createEphemeralHydrogenRouteSessionManager(
  request: Request,
): EphemeralHydrogenRouteSessionManager {
  let values = new Map<string, EphemeralSessionItem>();

  return {
    getSessionOrigin() {
      return new URL(request.url).origin;
    },
    getSessionItem(key: string) {
      return values.get(key);
    },
    setSessionItem(key: string, value: EphemeralSessionItem) {
      values.set(key, value);
    },
    removeSessionItem(key: string) {
      values.delete(key);
    },
  };
}

function applyResponseHeaders(
  requestContext: ReturnType<typeof createShopifyRequestContext>,
  response: Response,
): Response {
  try {
    requestContext.applyResponseHeaders(response.headers, response.status);
    return response;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    // Some runtimes expose immutable response headers. Recreate the response so
    // Hydrogen can append its request-context headers at the final boundary.
    let mutableResponse = new Response(response.body, response);
    requestContext.applyResponseHeaders(
      mutableResponse.headers,
      mutableResponse.status,
    );
    return mutableResponse;
  }
}
