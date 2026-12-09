// scripts/changelog.ts: the changelog lines Changesets writes, the grouping
// under the headings a platform reads (### Breaking, ### Security), and the
// release notes of one version.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dependencyLine, notesOf, regroup, regroupNewest, releaseLine, unexplained } from "../scripts/changelog.ts";

test("a plain summary goes under the heading of its bump, a summary with a heading as it is", () => {
  assert.equal(releaseLine("Fix the pager.\n", "patch"), "\n\n### Fixes\n\n- Fix the pager.\n\n");
  assert.equal(releaseLine("Scheduled campaigns.\nWith a time zone.", "minor"), "\n\n### New\n\n- Scheduled campaigns.\n  With a time zone.\n\n");
  assert.equal(releaseLine("Drop Node 24.", "major"), "\n\n### Breaking\n\n- Drop Node 24.\n\n");
  assert.equal(releaseLine("### Security\n\n- SQL box refuses ATTACH.", "patch"), "\n\n### Security\n\n- SQL box refuses ATTACH.\n\n");
  assert.equal(dependencyLine([]), "");
  assert.match(dependencyLine([{ name: "@kamubase/core", newVersion: "0.2.1" }]), /### Fixes\n\n- Requires `@kamubase\/core` \^0\.2\.1\./);
});

// What Changesets writes from those lines: its own type headings around ours.
const written = `## 0.3.0

### Minor Changes

### New

- Threads can be locked.

### Breaking

- \`createTalk\` takes \`limits\` as an object.

### Patch Changes

### Fixes

- The pager keeps the filter.

### Security

- The SQL box refuses ATTACH.

### Fixes

- Requires \`@kamubase/core\` ^0.2.1.
`;

const grouped = `## 0.3.0

### Breaking

- \`createTalk\` takes \`limits\` as an object.

### Security

- The SQL box refuses ATTACH.

### New

- Threads can be locked.

### Fixes

- The pager keeps the filter.
- Requires \`@kamubase/core\` ^0.2.1.
`;

test("a section gets one heading per group, Breaking, Security, New, Fixes", () => {
  assert.equal(regroup(written), grouped);
  assert.equal(regroup(grouped), grouped, "a grouped section stays as it is");
});

test("only the newest section of a CHANGELOG.md is regrouped, and the notes of a version are its section", () => {
  const old = "## 0.2.1\n\n### Fixes\n\n- Old fix.\n";
  const changelog = `# @kamubase/comments\n\n${written}\n${old}`;
  const next = regroupNewest(changelog);
  assert.equal(next, `# @kamubase/comments\n\n${grouped}\n${old}`);
  assert.equal(regroupNewest(next), next);
  assert.equal(notesOf(next, "0.3.0"), grouped.replace("## 0.3.0\n\n", ""));
  assert.equal(notesOf(next, "0.2.1"), "### Fixes\n\n- Old fix.\n");
  assert.equal(notesOf(next, "0.2.0"), null);
});

test("a release only because a dependency left its range is refused", () => {
  const plan = [
    { name: "@kamubase/core", type: "minor", oldVersion: "0.2.0", newVersion: "0.3.0", changesets: ["a"] },
    { name: "@kamubase/comments", type: "patch", oldVersion: "0.2.0", newVersion: "0.2.1", changesets: [] },
    { name: "@kamubase/courses", type: "none", oldVersion: "0.2.0", newVersion: "0.2.0", changesets: [] },
  ];
  assert.deepEqual(unexplained(plan).map((r) => r.name), ["@kamubase/comments"]);
});
