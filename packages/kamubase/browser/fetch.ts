// A server's Request and Response, for the worker the app runs in.
//
// A browser's Request and Response drop "forbidden" headers (Cookie, Host,
// Origin, Set-Cookie, ...) at construction, which is right for a page and
// wrong for a server: Hono reads Host and Origin, Better Auth reads Cookie
// and writes Set-Cookie, and both build new Request/Response objects from
// old ones. Without this every request is refused at the host check. The
// worker runs nothing but the app, so its constructors keep every header,
// as Node's do. The spike (studio branch spike/kamubase-preview) found that
// they must be replaced in the worker's global scope, before the app runs:
// the library and its dependencies call `new Request` / `new Response`
// themselves.

let installed = false;

export function installServerFetchTypes(): void {
  if (installed) return;
  installed = true;
  const NativeRequest = globalThis.Request;
  const NativeResponse = globalThis.Response;
  // A free-standing Headers keeps every header (only a Request's or a
  // Response's own filters), so the copies live in one of those.
  const copy = (src: HeadersInit | undefined, into = new Headers()) => {
    if (!src) return into;
    if (src instanceof Headers) {
      src.forEach((v, k) => {
        if (k !== "set-cookie") into.set(k, v);
      });
      // forEach joins Set-Cookie values; getSetCookie() gives them one by one.
      for (const v of src.getSetCookie()) into.append("set-cookie", v);
      return into;
    }
    const entries = Array.isArray(src) ? (src as [string, string][]) : Object.entries(src as Record<string, string>);
    for (const [k, v] of entries) {
      if (k.toLowerCase() === "set-cookie") into.append(k, v);
      else into.set(k, v);
    }
    return into;
  };
  class ServerRequest extends NativeRequest {
    #headers: Headers;
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(input, init);
      this.#headers = init?.headers !== undefined ? copy(init.headers) : copy(input instanceof NativeRequest ? input.headers : undefined);
    }
    override get headers(): Headers {
      return this.#headers;
    }
    override clone(): Request {
      const c = super.clone();
      Object.defineProperty(c, "headers", { value: copy(this.#headers) });
      return c;
    }
  }
  class ServerResponse extends NativeResponse {
    #headers: Headers;
    constructor(body?: BodyInit | null, init?: ResponseInit) {
      super(body, init);
      this.#headers = copy(init?.headers);
      // A body the platform types (a string, a Blob) gets its content type from the native object.
      if (!this.#headers.has("content-type") && super.headers.has("content-type")) this.#headers.set("content-type", super.headers.get("content-type")!);
    }
    override get headers(): Headers {
      return this.#headers;
    }
    override clone(): Response {
      const c = super.clone();
      Object.defineProperty(c, "headers", { value: copy(this.#headers) });
      return c;
    }
    static override redirect(url: string | URL, status = 302): Response {
      return new ServerResponse(null, { status, headers: { location: String(url) } });
    }
    static override json(data: unknown, init?: ResponseInit): Response {
      const h = copy(init?.headers);
      if (!h.has("content-type")) h.set("content-type", "application/json");
      return new ServerResponse(JSON.stringify(data), { ...init, headers: h });
    }
  }
  globalThis.Request = ServerRequest as typeof Request;
  globalThis.Response = ServerResponse as typeof Response;
}

/**
 * The app's cookies. A Set-Cookie in a Response made by a service worker
 * never reaches the browser's jar, so the runtime keeps one: what the app
 * sets is sent back on every later request. Simplified to one origin and
 * one path: names and values, removed by `Max-Age=0` or a past `Expires`.
 */
export class CookieJar {
  #cookies = new Map<string, string>();
  store(setCookies: string[]): void {
    for (const line of setCookies) {
      const [pair = "", ...attrs] = line.split(";");
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const gone =
        attrs.some((a) => /^\s*max-age\s*=\s*(0|-)/i.test(a)) ||
        attrs.some((a) => /^\s*expires\s*=/i.test(a) && Date.parse(a.slice(a.indexOf("=") + 1)) < Date.now());
      if (gone || value === "") this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
  }
  header(): string | null {
    return this.#cookies.size ? [...this.#cookies].map(([k, v]) => `${k}=${v}`).join("; ") : null;
  }
  clear(): void {
    this.#cookies.clear();
  }
  /** The cookies as name/value pairs, to carry them into the next worker. */
  entries(): [string, string][] {
    return [...this.#cookies];
  }
  /** Takes over pairs from `entries()` of an earlier jar. */
  load(pairs: [string, string][]): void {
    for (const [name, value] of pairs) this.#cookies.set(name, value);
  }
}
