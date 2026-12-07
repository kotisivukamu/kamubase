// A small HTTP proxy in front of an app for the browser tests: it logs every
// request (with its Sec-Purpose, so a prefetch is told from a click) and can
// hold each one for a while, to stand in for the network between Finland and
// Frankfurt. Not a test file itself.
import { createServer, request, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";

export interface Logged {
  method: string;
  url: string;
  purpose: string;
  at: number;
}

export const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

export interface Proxy {
  log: Logged[];
  /** Milliseconds each request waits before it reaches the app (one round trip). */
  delay: number;
  close(): Promise<void>;
}

/** Listens on `port` and forwards to the app on `target`, Host header unchanged. */
export function startProxy(port: number, target: number): Promise<Proxy> {
  const proxy: Proxy = { log: [], delay: 0, close: () => new Promise((r) => server.close(() => r())) };
  const server: Server = createServer((req, res) => {
    proxy.log.push({ method: req.method ?? "", url: req.url ?? "", purpose: String(req.headers["sec-purpose"] ?? ""), at: Date.now() });
    const go = () => {
      const upstream = request({ host: "127.0.0.1", port: target, method: req.method, path: req.url, headers: req.headers }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      });
      upstream.on("error", () => {
        res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
    };
    if (proxy.delay > 0) setTimeout(go, proxy.delay);
    else go();
  });
  server.keepAliveTimeout = 30_000;
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(proxy)));
}
