// The agent approval page (/mcp/approve): keeps the quick choices and the
// area rows in step. Choosing "everything" or "view only" sets every area;
// changing an area checks the quick choice it now matches, or neither.
// The page works without this: the server caps the areas at "view only"
// when that is chosen and otherwise takes the rows as they are.
(() => {
  const root = document.querySelector("[data-kb-grant]");
  if (!root) return;
  const presets = [...root.querySelectorAll('input[type="radio"][name="preset"]')];
  const areas = [...root.querySelectorAll("[data-kb-grant-area]")].map((el) => [...el.querySelectorAll('input[type="radio"]')]);
  // An area's highest level is its last choice (none, read, write).
  const set = (radios, value) => {
    const pick = value === "max" ? radios.at(-1) : radios.find((r) => r.value === value);
    if (pick) pick.checked = true;
  };
  const sync = () => {
    const all = areas.every((radios) => radios.at(-1).checked);
    const read = areas.every((radios) => radios.find((r) => r.value === "read")?.checked);
    for (const p of presets) p.checked = (p.value === "all" && all) || (p.value === "read" && read && !all);
  };
  for (const p of presets) {
    p.addEventListener("change", () => {
      if (!p.checked) return;
      for (const radios of areas) set(radios, p.value === "all" ? "max" : "read");
    });
  }
  for (const radios of areas) for (const r of radios) r.addEventListener("change", sync);
})();
