// Path joining for code that must not import node:path (it runs in the
// browser too, see host.ts). Paths are posix: an instance runs on Linux, the
// browser host's file tree is posix too.

/** The parts joined with "/", repeated slashes made one and a trailing one dropped (a root "/" stays). */
export function joinPath(...parts: string[]): string {
  const joined = parts.filter((p) => p !== "").join("/").replace(/\/{2,}/g, "/");
  return joined.length > 1 ? joined.replace(/\/$/, "") : joined;
}

/** The last segment of a path, trailing slashes ignored. */
export function baseName(path: string): string {
  return path.replace(/\/+$/, "").split("/").pop() ?? "";
}
