// build/bump.mjs, the update's version bump (build.sh KAMU_MODE=update).
import assert from "node:assert/strict";
import { test } from "node:test";
import { bump } from "../build/bump.mjs";

test("bump sets @kamubase/core and leaves the rest", () => {
  const before = JSON.stringify({
    name: "acme",
    dependencies: { "@kamubase/core": "0.2.0", "left-pad": "1.3.0" },
    devDependencies: { tailwindcss: "4.3.5", typescript: "^7.0.2" },
  });
  const text = bump(before, "0.2.3");
  assert.deepEqual(JSON.parse(text), {
    name: "acme",
    dependencies: { "@kamubase/core": "0.2.3", "left-pad": "1.3.0" },
    devDependencies: { tailwindcss: "4.3.5", typescript: "^7.0.2" },
  });
  assert.ok(text.endsWith("}\n"));
});

test("bump leaves any other @kamubase package alone: only the core is updated", () => {
  const text = bump(JSON.stringify({ dependencies: { "@kamubase/core": "0.2.0", "@kamubase/comments": "0.1.1" } }), "0.3.0");
  assert.deepEqual(JSON.parse(text).dependencies, { "@kamubase/core": "0.3.0", "@kamubase/comments": "0.1.1" });
});

test("bump refuses a version that is not x.y.z and a package.json without @kamubase/core", () => {
  assert.throws(() => bump(JSON.stringify({ dependencies: { "@kamubase/core": "0.1.1" } }), "^0.2.0"), /x\.y\.z/);
  assert.throws(() => bump(JSON.stringify({ dependencies: { hono: "4.0.0" } }), "0.2.0"), /does not depend on @kamubase\/core/);
  assert.throws(() => bump(JSON.stringify({ dependencies: { "@kamubase/comments": "0.1.1" } }), "0.2.0"), /does not depend on @kamubase\/core/);
});
