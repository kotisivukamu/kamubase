// A lesson's video from YouTube or Vimeo instead of an uploaded file. The
// teacher pastes a link (or the provider's embed code); only the provider,
// the video id and Vimeo's hash of an unlisted video are kept, never the
// pasted text. The player is the provider's privacy-friendly embed, framed
// by the instance's own player page (see pages.ts), whose CSP allows that
// one frame origin.

export type EmbedProvider = "youtube" | "vimeo";

export interface Embed {
  provider: EmbedProvider;
  id: string;
  /** Vimeo's hash of an unlisted video (`vimeo.com/<id>/<hash>`, `?h=<hash>`); null otherwise. */
  hash: string | null;
}

/** The origin each provider's player is framed from: the page's frame-src. */
export const EMBED_ORIGINS: Record<EmbedProvider, string> = {
  youtube: "https://www.youtube-nocookie.com",
  vimeo: "https://player.vimeo.com",
};

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d{1,12}$/;
const VIMEO_HASH = /^[0-9a-f]{6,32}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
const VIMEO_HOSTS = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);
const MAX_INPUT = 2000;

/**
 * The provider and id of a YouTube or Vimeo link, or null for anything else.
 * Accepted (http or https, or no scheme):
 *   youtube.com/watch?v=ID, youtu.be/ID, youtube.com/embed/ID,
 *   youtube-nocookie.com/embed/ID, youtube.com/shorts/ID, youtube.com/live/ID,
 *   youtube.com/v/ID
 *   vimeo.com/ID, vimeo.com/ID/HASH, vimeo.com/channels/NAME/ID,
 *   vimeo.com/manage/videos/ID[/HASH], player.vimeo.com/video/ID[?h=HASH]
 * and embed code (HTML) whose first `<iframe src="...">` is one of these.
 */
export function parseEmbed(input: string): Embed | null {
  let text = input.trim();
  if (text.length === 0 || text.length > MAX_INPUT) return null;
  // The provider's "embed" code (Vimeo's wraps the iframe in a div): only the iframe's src is read.
  if (text.startsWith("<")) {
    const src = /<iframe\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(text);
    if (!src) return null;
    text = (src[1] ?? src[2] ?? "").replace(/&amp;/g, "&").trim();
  }
  if (/^\/\//.test(text)) text = `https:${text}`;
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);

  if (host === "youtu.be") return youtube(parts.length === 1 ? parts[0] : undefined);
  if (YOUTUBE_HOSTS.has(host)) {
    if (parts.length === 1 && parts[0] === "watch") return youtube(url.searchParams.get("v") ?? undefined);
    if (parts.length === 2 && ["embed", "shorts", "live", "v"].includes(parts[0]!)) return youtube(parts[1]);
    return null;
  }
  if (VIMEO_HOSTS.has(host)) {
    const h = url.searchParams.get("h");
    if (host === "player.vimeo.com") return parts.length === 2 && parts[0] === "video" ? vimeo(parts[1], h) : null;
    if (parts.length === 1) return vimeo(parts[0], h);
    if (parts.length === 2 && VIMEO_ID.test(parts[0]!)) return vimeo(parts[0], parts[1]!);
    if (parts.length === 3 && parts[0] === "channels") return vimeo(parts[2], h);
    if ((parts.length === 3 || parts.length === 4) && parts[0] === "manage" && parts[1] === "videos") return vimeo(parts[2], parts[3] ?? h);
    return null;
  }
  return null;
}

function youtube(id: string | undefined): Embed | null {
  return id !== undefined && YOUTUBE_ID.test(id) ? { provider: "youtube", id, hash: null } : null;
}

function vimeo(id: string | undefined, hash: string | null): Embed | null {
  if (id === undefined || !VIMEO_ID.test(id)) return null;
  if (hash !== null && !VIMEO_HASH.test(hash)) return null;
  return { provider: "vimeo", id, hash };
}

/** The player URL framed on the player page: youtube-nocookie, or Vimeo with Do Not Track. */
export function embedSrc(e: Embed): string {
  if (e.provider === "youtube") return `${EMBED_ORIGINS.youtube}/embed/${e.id}?rel=0`;
  return `${EMBED_ORIGINS.vimeo}/video/${e.id}?dnt=1${e.hash ? `&h=${e.hash}` : ""}`;
}

/** The video's own page at the provider, for the teacher. */
export function embedPageUrl(e: Embed): string {
  if (e.provider === "youtube") return `https://www.youtube.com/watch?v=${e.id}`;
  return `https://vimeo.com/${e.id}${e.hash ? `/${e.hash}` : ""}`;
}

/** A stored embed (the lesson's columns), checked again: a row edited by hand never reaches a page unchecked. */
export function storedEmbed(provider: string | null, id: string | null, hash: string | null): Embed | null {
  if (provider === "youtube") return youtube(id ?? undefined);
  if (provider === "vimeo") return vimeo(id ?? undefined, hash);
  return null;
}

interface VideoColumns {
  video_key: string | null;
  embed_provider: string | null;
  embed_id: string | null;
  embed_hash: string | null;
}

/** A lesson's YouTube or Vimeo video, or null. */
export const embedOf = (l: VideoColumns): Embed | null => storedEmbed(l.embed_provider, l.embed_id, l.embed_hash);

/** Whether a lesson has a video: an uploaded file or an embedded one. */
export const hasVideo = (l: VideoColumns): boolean => l.video_key !== null || embedOf(l) !== null;
