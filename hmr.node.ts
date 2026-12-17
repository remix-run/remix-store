import { createFetchProxy } from "remix/fetch-proxy";
import { serve, type FetchServer } from "remix/node-fetch-server";
import { createHmrReadyFetch, run } from "remix/node-hmr";

const hmrProxyPort = parsePort("PORT", 44100, { allowZero: true });
let shuttingDown = false;
let hmrProxyServer: FetchServer | undefined;
let hmrEventServer: FetchServer | undefined;
let hmrRunner: ReturnType<typeof run> | undefined;

process.on("SIGINT", () => {
  void shutdown();
});
process.on("SIGTERM", () => {
  void shutdown();
});

try {
  let hmrProxyFetch: ((request: Request) => Promise<Response>) | undefined;

  hmrProxyServer = await serve({
    port: hmrProxyPort,
    hostname: "127.0.0.1",
    fetch(request) {
      if (!hmrProxyFetch) return new Response(null, { status: 503 });
      return hmrProxyFetch(request);
    },
  });

  let appPort = parsePort("APP_PORT", hmrProxyServer.port + 1);
  let hmrEventPort = process.env.HMR_EVENT_PORT
    ? parsePort("HMR_EVENT_PORT", appPort + 1, { allowZero: true })
    : parsePort("HMR_PORT", appPort + 1, { allowZero: true });

  hmrEventServer = await serve({
    port: hmrEventPort,
    hostname: "127.0.0.1",
    fetch(request) {
      let response = hmrRunner?.fetch?.(request);
      if (!response) return new Response(null, { status: 404 });
      response.headers.set("Access-Control-Allow-Origin", "*");
      return response;
    },
  });

  if (!shuttingDown) {
    hmrRunner = run("server.node.ts", {
      env: {
        ...process.env,
        PORT: String(appPort),
        HMR_PROXY_PORT: String(hmrProxyServer.port),
      },
      nodeArgs: [
        "--import",
        "remix/node-tsx",
        "--import",
        "remix/component-hmr/node",
      ],
      browserHmrChannel: {
        mode: "fetch",
        pathname: "/hmr",
        publicUrl: `http://127.0.0.1:${hmrEventServer.port}/hmr`,
      },
    });

    let proxyFetch = createFetchProxy(`http://127.0.0.1:${appPort}`, {
      xForwardedHeaders: true,
    });
    hmrProxyFetch = createHmrReadyFetch(hmrRunner, proxyFetch);

    console.log(
      `Development proxy listening on http://127.0.0.1:${hmrProxyServer.port}`,
    );
  }
} catch (error) {
  console.error("Failed to start HMR:", error);
  await shutdown(1);
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  try {
    await Promise.allSettled([
      hmrProxyServer?.stop(true),
      hmrEventServer?.stop(true),
    ]);
    await hmrRunner?.close();
  } finally {
    process.exit(exitCode);
  }
}

function parsePort(
  name: string,
  fallback: number,
  { allowZero = false }: { allowZero?: boolean } = {},
): number {
  let value = Number(process.env[name] ?? fallback);
  let min = allowZero ? 0 : 1;
  if (!Number.isInteger(value) || value < min || value > 65_535) {
    throw new Error(
      `Invalid ${name} value "${process.env[name] ?? ""}". Expected a port from ${min} to 65535.`,
    );
  }
  return value;
}
