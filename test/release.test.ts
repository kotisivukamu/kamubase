// scripts/release.ts, the helpers of .github/workflows/publish.yml.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, distTag, publishedPackages } from "../scripts/release.ts";

test("a version below npm's latest (an older line) never goes out as latest", () => {
  assert.equal(distTag("0.2.0", undefined), "latest", "a first publish");
  assert.equal(distTag("0.3.1", "0.3.0"), "latest");
  assert.equal(distTag("0.3.0", "0.3.0"), "latest", "a re-run");
  assert.equal(distTag("0.2.1", "0.3.0"), "release-0.2");
  assert.equal(distTag("0.2.10", "0.3.0"), "release-0.2");
  assert.equal(distTag("1.4.2", "2.0.0"), "release-1");
  assert.ok(compare("0.10.0", "0.9.9") > 0);
  assert.throws(() => distTag("0.3.0-beta.1", "0.2.0"), /x\.y\.z/);
});

test("each published package is released with its repo template, core first", () => {
  assert.deepEqual(
    publishedPackages().map((p) => [p.name, p.app]),
    [
      ["@kamubase/core", "base"],
      ["@kamubase/courses", "lms"],
      ["@kamubase/newsletter", "news"],
      ["@kamubase/comments", "talk"],
    ],
  );
  for (const p of publishedPackages()) assert.match(p.version, /^\d+\.\d+\.\d+$/);
});
