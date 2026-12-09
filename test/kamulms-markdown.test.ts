import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error: a plain browser module without types
import { parse, parseInline, safeHref } from "../blueprints/courses/public/courses/markdown.js";

const text = (t: string) => ({ type: "text", text: t });

test("lesson Markdown: blocks", () => {
  const src = [
    "# Otsikko",
    "## Toinen",
    "### Kolmas",
    "#### Ei otsikko",
    "",
    "Rivi yksi",
    "rivi kaksi",
    "",
    "- a",
    "* b",
    "  jatkuu",
    "",
    "3. kolme",
    "4) neljä",
    "",
    "```js",
    "<script>alert(1)</script>",
    "  sisennys",
    "```",
    "# C#",
  ].join("\r\n");
  assert.deepEqual(parse(src), [
    { type: "heading", level: 1, children: [text("Otsikko")] },
    { type: "heading", level: 2, children: [text("Toinen")] },
    { type: "heading", level: 3, children: [text("Kolmas")] },
    { type: "paragraph", children: [text("#### Ei otsikko")] },
    { type: "paragraph", children: [text("Rivi yksi"), { type: "br" }, text("rivi kaksi")] },
    { type: "list", ordered: false, start: 1, items: [[text("a")], [text("b jatkuu")]] },
    { type: "list", ordered: true, start: 3, items: [[text("kolme")], [text("neljä")]] },
    { type: "code", text: "<script>alert(1)</script>\n  sisennys" },
    { type: "heading", level: 1, children: [text("C#")] },
  ]);
  assert.deepEqual(parse(""), []);
  assert.deepEqual(parse("```\nauki jäänyt"), [{ type: "code", text: "auki jäänyt" }]);
  // A paragraph ends where a list starts.
  assert.deepEqual(parse("teksti\n- kohta").map((b: { type: string }) => b.type), ["paragraph", "list"]);
});

test("lesson Markdown: inline", () => {
  assert.deepEqual(parseInline("**lihava** ja *kursiivi* ja `koodi **ei**`"), [
    { type: "strong", children: [text("lihava")] },
    text(" ja "),
    { type: "em", children: [text("kursiivi")] },
    text(" ja "),
    { type: "code", text: "koodi **ei**" },
  ]);
  assert.deepEqual(parseInline("*a **b** c*"), [
    { type: "em", children: [text("a "), { type: "strong", children: [text("b")] }, text(" c")] },
  ]);
  assert.deepEqual(parseInline("2 * 3 * 4 ja **auki"), [text("2 * 3 * 4 ja **auki")]);
  assert.deepEqual(parseInline("\\*ei\\*"), [text("*ei*")]);
  assert.deepEqual(parseInline("<b>ei html</b>"), [text("<b>ei html</b>")]);
});

test("lesson Markdown: only http, https and mailto links", () => {
  assert.deepEqual(parseInline("[Sivu](https://example.fi/a?b=1) ja [**posti**](mailto:a@b.fi)"), [
    { type: "link", href: "https://example.fi/a?b=1", children: [text("Sivu")] },
    text(" ja "),
    { type: "link", href: "mailto:a@b.fi", children: [{ type: "strong", children: [text("posti")] }] },
  ]);
  for (const bad of ["javascript:alert(1)", "JavaScript:alert(1)", " javascript:alert(1)", "data:text/html,x", "/suhteellinen", "vbscript:x", "file:///etc/passwd"]) {
    assert.equal(safeHref(bad), null, bad);
    assert.deepEqual(parseInline(`[x](${bad})`), [text(`[x](${bad})`)], bad);
  }
  assert.equal(safeHref("http://example.fi"), "http://example.fi/");
  // Link text cannot hold another link.
  const nested = parseInline("[[a](https://a.fi)](https://b.fi)");
  assert.deepEqual(nested[0], { type: "link", href: "https://a.fi/", children: [text("[a")] });
  assert.deepEqual(nested.slice(1), [text("](https://b.fi)")]);
});
