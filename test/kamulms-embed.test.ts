import assert from "node:assert/strict";
import { test } from "node:test";
import { embedPageUrl, embedSrc, parseEmbed } from "../blueprints/courses/src/courses/embed.ts";

const YT = "dQw4w9WgXcQ";

test("lesson embeds: the YouTube link forms a teacher pastes", () => {
  for (const link of [
    `https://www.youtube.com/watch?v=${YT}`,
    `https://www.youtube.com/watch?v=${YT}&t=42s&list=PL123`,
    `https://youtube.com/watch?feature=share&v=${YT}`,
    `http://m.youtube.com/watch?v=${YT}`,
    `https://youtu.be/${YT}`,
    `https://youtu.be/${YT}?si=AbCdEf123`,
    `youtu.be/${YT}`,
    `www.youtube.com/watch?v=${YT}`,
    `https://www.youtube.com/embed/${YT}`,
    `https://www.youtube-nocookie.com/embed/${YT}?start=10`,
    `https://www.youtube.com/shorts/${YT}`,
    `https://www.youtube.com/live/${YT}?feature=share`,
    `  https://youtu.be/${YT}  `,
    `<iframe width="560" height="315" src="https://www.youtube.com/embed/${YT}?si=x" title="YouTube video player" frameborder="0" allowfullscreen></iframe>`,
    `<iframe src='//www.youtube-nocookie.com/embed/${YT}'></iframe>`,
  ]) {
    assert.deepEqual(parseEmbed(link), { provider: "youtube", id: YT, hash: null }, link);
  }
});

test("lesson embeds: the Vimeo link forms, unlisted ones with their hash", () => {
  const cases: [string, string, string | null][] = [
    ["https://vimeo.com/76979871", "76979871", null],
    ["https://vimeo.com/76979871?share=copy", "76979871", null],
    ["https://www.vimeo.com/76979871", "76979871", null],
    ["https://vimeo.com/76979871/8f2a9c1d3e", "76979871", "8f2a9c1d3e"],
    ["https://vimeo.com/channels/staffpicks/76979871", "76979871", null],
    ["https://vimeo.com/manage/videos/76979871", "76979871", null],
    ["https://vimeo.com/manage/videos/76979871/8f2a9c1d3e", "76979871", "8f2a9c1d3e"],
    ["https://player.vimeo.com/video/76979871", "76979871", null],
    ["https://player.vimeo.com/video/76979871?h=8f2a9c1d3e&badge=0", "76979871", "8f2a9c1d3e"],
    ['<div style="padding:56.25% 0 0 0;position:relative;"><iframe src="https://player.vimeo.com/video/76979871?h=8f2a9c1d3e&amp;badge=0&amp;autopause=0" frameborder="0" allow="autoplay; fullscreen" title="x"></iframe></div><script src="https://player.vimeo.com/api/player.js"></script>', "76979871", "8f2a9c1d3e"],
    ['<iframe src="https://player.vimeo.com/video/76979871?h=8f2a9c1d3e&amp;badge=0" frameborder="0"></iframe>', "76979871", "8f2a9c1d3e"],
  ];
  for (const [link, id, hash] of cases) {
    assert.deepEqual(parseEmbed(link), { provider: "vimeo", id, hash }, link);
  }
});

test("lesson embeds: anything else is refused", () => {
  for (const link of [
    "",
    "   ",
    "https://example.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
    "https://evil.example/youtu.be/dQw4w9WgXcQ",
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ<script>",
    "https://www.youtube.com/watch",
    "https://www.youtube.com/@channel",
    "https://www.youtube.com/playlist?list=PL123",
    "https://youtu.be/dQw4w9WgXcQ/extra",
    "javascript:alert(1)//youtu.be/dQw4w9WgXcQ",
    "data:text/html,youtu.be/dQw4w9WgXcQ",
    "ftp://youtu.be/dQw4w9WgXcQ",
    "https://user:pw@youtu.be/dQw4w9WgXcQ",
    "https://youtu.be:8443/dQw4w9WgXcQ",
    "https://vimeo.com/abc",
    "https://vimeo.com/76979871/NOT-A-HASH",
    "https://player.vimeo.com/video/76979871?h=<x>",
    "https://vimeo.com/showcase/123",
    "https://dailymotion.com/video/x7tgad0",
    "https://www.facebook.com/watch/?v=123",
    "<iframe src=\"https://evil.example/embed/dQw4w9WgXcQ\"></iframe>",
    "<iframe></iframe>",
    "<p>https://youtu.be/dQw4w9WgXcQ</p>",
    '<iframe data-src="https://youtu.be/dQw4w9WgXcQ"></iframe>',
    '<script src="https://youtu.be/dQw4w9WgXcQ"></script>',
    `https://youtu.be/${"a".repeat(3000)}`,
  ]) {
    assert.equal(parseEmbed(link), null, link);
  }
});

test("lesson embeds: the player URLs are the privacy-friendly ones", () => {
  assert.equal(embedSrc({ provider: "youtube", id: YT, hash: null }), `https://www.youtube-nocookie.com/embed/${YT}?rel=0`);
  assert.equal(embedSrc({ provider: "vimeo", id: "76979871", hash: null }), "https://player.vimeo.com/video/76979871?dnt=1");
  assert.equal(embedSrc({ provider: "vimeo", id: "76979871", hash: "8f2a9c1d3e" }), "https://player.vimeo.com/video/76979871?dnt=1&h=8f2a9c1d3e");
  assert.equal(embedPageUrl({ provider: "vimeo", id: "76979871", hash: "8f2a9c1d3e" }), "https://vimeo.com/76979871/8f2a9c1d3e");
  assert.equal(embedPageUrl({ provider: "youtube", id: YT, hash: null }), `https://www.youtube.com/watch?v=${YT}`);
});
