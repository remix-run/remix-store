import { once } from "node:events";
import * as http from "node:http";

import { createFetchProxy } from "remix/fetch-proxy";
import { createHmrReadyFetch, run } from "remix/node-hmr";
import { createRequestListener } from "remix/node-fetch-server";

const hmrProxyPort = parsePort("PORT", 44100);
const appPort = parsePort("APP_PORT", hmrProxyPort + 1);
const hmrEventPort = parsePort("HMR_EVENT_PORT", appPort + 1);

const server = http.createServer();

let shuttingDown = false;
let hmrRunner: ReturnType<typeof run> | undefined;

process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());

try {
  server.listen(hmrProxyPort, "127.0.0.1");
  await once(server, "listening");

  if (!shuttingDown) {
    hmrRunner = run("server.node.ts", {
      env: {
        ...process.env,
        PORT: String(appPort),
        HMR_PROXY_PORT: String(hmrProxyPort),
      },
      nodeArgs: [
        "--import",
        "remix/node-tsx",
        "--import",
        "./blocks-ssr.node.ts",
        "--import",
        "remix/component-hmr/node",
      ],
      browserHmrChannel: { port: hmrEventPort },
    });

    let proxyFetch = createFetchProxy(`http://127.0.0.1:${appPort}`, {
      xForwardedHeaders: true,
    });
    server.on(
      "request",
      createRequestListener(createHmrReadyFetch(hmrRunner, proxyFetch)),
    );

    console.log(
      `Development proxy listening on http://127.0.0.1:${hmrProxyPort}`,
    );
  }
} catch (error) {
  console.error(
    `Failed to start HMR on http://127.0.0.1:${hmrProxyPort}:`,
    error,
  );
  shutdown(1);
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close(() =>
    Promise.resolve(hmrRunner?.close()).finally(() => process.exit(exitCode)),
  );
  server.closeAllConnections();
}

function parsePort(name: string, fallback: number): number {
  let value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value <= 0 || value > 65_535) {
    throw new Error(
      `Invalid ${name} value "${process.env[name] ?? ""}". Expected a port from 1 to 65535.`,
    );
  }
  return value;
}
