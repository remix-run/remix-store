import { serve } from "remix/node-fetch-server";
import type { FetchHandler } from "remix/node-fetch-server";

import {
  CDN_ORIGIN_SECRET_HEADER,
  normalizeNodeRequest,
  resolveNodeBuyerIp,
} from "./app/buyer-ip.ts";
import { app, closeNodeApp } from "./app/node.ts";

const isHmr = Boolean(
  process.env.NODE_ENV === "development" && process.env.REMIX_NODE_HMR,
);
const hmrProxyPort = process.env.HMR_PROXY_PORT
  ? parsePort("HMR_PROXY_PORT", process.env.HMR_PROXY_PORT)
  : null;
const port = parsePort("PORT", process.env.PORT ?? "44100");

const handler: FetchHandler = (request, client) => {
  let buyerIp = resolveNodeBuyerIp(request, process.env, client.address);
  let normalizedRequest = normalizeNodeRequest(request, process.env);
  // Shopify's generic API proxy forwards most request headers upstream.
  normalizedRequest.headers.delete(CDN_ORIGIN_SECRET_HEADER);
  return app.fetch(normalizedRequest, { buyerIp, env: process.env });
};

const server = await serve({
  port,
  trustProxy: isHmr || process.env.TRUST_PROXY === "true",
  fetch: handler,
});

if (isHmr) {
  let nodeHmr = await import("remix/node-hmr/runtime");
  nodeHmr.emitServerReady();
}

console.log(
  `Server listening on http://localhost:${hmrProxyPort ?? server.port}`,
);

function parsePort(name: string, value: string): number {
  let port = Number(value);
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
    throw new Error(
      `Invalid ${name} value "${value}". Expected a port from 1 to 65535.`,
    );
  }
  return port;
}

let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) {
    await server.stop(true);
    return;
  }
  shuttingDown = true;

  if (process.env.NODE_ENV === "development") {
    await server.stop(true);
  } else {
    let timeout = setTimeout(() => {
      console.warn("Closing remaining server connections after 30 seconds");
      void server.stop(true);
    }, 30_000);
    timeout.unref();

    await server.stop();
    clearTimeout(timeout);
  }

  try {
    await closeNodeApp();
  } catch (error) {
    console.error("Failed to close asset server:", error);
    process.exitCode = 1;
  }
}

process.on("SIGINT", () => {
  void shutdown();
});
process.on("SIGTERM", () => {
  void shutdown();
});
