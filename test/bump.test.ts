// build/bump.mjs, the update's version bump (build.sh KAMU_MODE=update).
import assert from "node:assert/strict";
import { test } from "node:test";
import { bump } from "../build/bump.mjs";

test("bump sets the repo's app package and leaves @kamubase/core and the rest", () => {
  const before = JSON.stringify({
    name: "acme",
    dependencies: { "@kamubase/comments": "0.1.1", "left-pad": "1.3.0" },
    devDependencies: { "@kamubase/core": "^0.1.1", typescript: "^7.0.2" },
  });
  const { text, changed } = bump(before, "0.2.0");
  assert.equal(changed, "@kamubase/comments");
  assert.deepEqual(JSON.parse(text), {
    name: "acme",
    dependencies: { "@kamubase/comments": "0.2.0", "left-pad": "1.3.0" },
    devDependencies: { "@kamubase/core": "^0.1.1", typescript: "^7.0.2" },
  });
  assert.ok(text.endsWith("}\n"));
});

test("bump sets @kamubase/core in a base repo, and a named package when asked", () => {
  const base = bump(JSON.stringify({ dependencies: { "@kamubase/core": "0.2.0" } }), "0.2.3");
  assert.equal(base.changed, "@kamubase/core");
  assert.equal(JSON.parse(base.text).dependencies["@kamubase/core"], "0.2.3");
  const two = JSON.stringify({ dependencies: { "@kamubase/comments": "0.2.0", "@kamubase/courses": "0.4.0" } });
  assert.throws(() => bump(two, "0.4.1"), /name the package/);
  const named = JSON.parse(bump(two, "0.4.1", "@kamubase/courses").text);
  assert.deepEqual(named.dependencies, { "@kamubase/comments": "0.2.0", "@kamubase/courses": "0.4.1" });
});

test("bump refuses a version that is not x.y.z, a package.json without @kamubase and a package it does not depend on", () => {
  assert.throws(() => bump(JSON.stringify({ dependencies: { "@kamubase/core": "0.1.1" } }), "^0.2.0"), /x\.y\.z/);
  assert.throws(() => bump(JSON.stringify({ dependencies: { hono: "4.0.0" } }), "0.2.0"), /no @kamubase/);
  assert.throws(() => bump(JSON.stringify({ dependencies: { "@kamubase/core": "0.1.1" } }), "0.2.0", "@kamubase/comments"), /does not depend on/);
});
