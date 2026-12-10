import { host } from "./host.ts";
import { joinPath } from "./paths.ts";

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
};

export const ASSET_CACHE_CONTROL = "public, max-age=300";

export interface Assets {
  /** File names in the folder, sorted. */
  readonly names: string[];
  /** The file as UTF-8 text, e.g. to fill in a template. Throws for a name not in the folder. */
  text(name: string): string;
  /**
   * The file as a 200 response with its content type and
   * `cache-control: public, max-age=300`. `headers` are set on top and win.
   * Null for a name not in the folder, so the caller picks its own 404.
   * Given the request, a text file over 1 KB goes gzipped to a client that
   * accepts it (compressed once, kept in memory).
   */
  response(name: string, headers?: Record<string, string>, request?: Request): Response | null;
}

/**
 * Reads an app's static files once, usually `new URL("../public", import.meta.url)`
 * so the folder is found next to `dist/` in the published package. Only files
 * directly in the folder; dotfiles are skipped. A file type missing from the
 * table above stops the boot rather than being served with a guessed type.
 */
export async function loadAssets(dir: string | URL): Promise<Assets> {
  const fs = host().files;
  const path = host().path(dir);
  const names = fs.list(path);
  if (!names) throw new Error(`kamubase: loadAssets: no folder ${path} (ENOENT)`);
  const files = new Map<string, { body: Uint8Array<ArrayBuffer>; type: string }>();
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
    const type = TYPES[ext];
    if (!type) throw new Error(`kamubase: no content type known for ${name} in ${path}`);
    const bytes = fs.read(joinPath(path, name));
    if (!bytes) throw new Error(`kamubase: ${name} in ${path} is gone`);
    files.set(name, { body: new Uint8Array(bytes), type });
  }
  const decoder = new TextDecoder();
  const gzipped = new Map<string, Uint8Array<ArrayBuffer> | null>();
  return {
    names: [...files.keys()].sort(),
    text(name) {
      const file = files.get(name);
      if (!file) throw new Error(`kamubase: no asset ${name} in ${path}`);
      return decoder.decode(file.body);
    },
    response(name, headers = {}, request) {
      // A Map lookup, so a name like "../x" or "a/b" simply misses.
      const file = files.get(name);
      if (!file) return null;
      const all = new Headers({ "content-type": file.type, "cache-control": ASSET_CACHE_CONTROL });
      for (const [key, value] of Object.entries(headers)) all.set(key, value);
      const compressible = file.body.length > 1024 && /^text\/|^application\/json|^image\/svg/.test(file.type);
      if (!compressible) return new Response(file.body, { status: 200, headers: all });
      all.append("vary", "accept-encoding");
      if (!/\bgzip\b/.test(request?.headers.get("accept-encoding") ?? "")) return new Response(file.body, { status: 200, headers: all });
      let gz = gzipped.get(name);
      if (gz === undefined) {
        // null: the host cannot gzip synchronously (the browser), so the file goes as it is.
        const packed = host().gzip(file.body);
        gzipped.set(name, (gz = packed && new Uint8Array(packed)));
      }
      if (gz === null) return new Response(file.body, { status: 200, headers: all });
      all.set("content-encoding", "gzip");
      return new Response(gz, { status: 200, headers: all });
    },
  };
}
