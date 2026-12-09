(() => {
  // src/js/internal/ensure-id.js
  var nextId = 0;
  function ensureId(element, prefix) {
    if (!element.id) {
      let id;
      do {
        id = `${prefix}-${++nextId}`;
      } while (element.ownerDocument.getElementById(id));
      element.id = id;
    }
    return element.id;
  }

  // src/js/internal/flat-menu.js
  var isDisabled = (item) => item.matches(':disabled, [disabled], [aria-disabled="true"]');
  var setActiveItem = (state, index) => {
    if (state.activeIndex > -1 && state.items[state.activeIndex]) {
      state.items[state.activeIndex].classList.remove("active");
    }
    state.activeIndex = index;
    if (state.activeIndex > -1 && state.items[state.activeIndex]) {
      const activeItem = state.items[state.activeIndex];
      activeItem.classList.add("active");
      ensureId(activeItem, "basecoat-menu-item");
      state.menu.setAttribute("aria-activedescendant", activeItem.id);
    } else {
      state.menu.removeAttribute("aria-activedescendant");
    }
  };
  function revealItem(state, index) {
    setActiveItem(state, index);
    const item = state.items[index];
    const itemRect = item.getBoundingClientRect();
    const popoverRect = state.popover.getBoundingClientRect();
    if (itemRect.top < popoverRect.top) state.popover.scrollTop -= popoverRect.top - itemRect.top;
    else if (itemRect.bottom > popoverRect.bottom) state.popover.scrollTop += itemRect.bottom - popoverRect.bottom;
  }
  function handleItemKey(state, event, afterActivate) {
    if (!state.items.length) {
      if (event.key === "Enter" || event.key === " ") event.preventDefault();
      return;
    }
    if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing) {
      event.preventDefault();
      const key = event.key.toLocaleLowerCase();
      const now = Date.now();
      state.search = now - (state.searchAt || 0) > 700 ? key : (state.search || "") + key;
      state.searchAt = now;
      const repeated = [...state.search].every((char) => char === key);
      const query = repeated ? key : state.search;
      const start = repeated ? state.activeIndex + 1 : Math.max(state.activeIndex, 0);
      for (let offset = 0; offset < state.items.length; offset++) {
        const index = (start + offset) % state.items.length;
        const item = state.items[index];
        if ((item.getAttribute("aria-label") || item.textContent.trim()).toLocaleLowerCase().startsWith(query)) {
          revealItem(state, index);
          return true;
        }
      }
      return;
    }
    let nextIndex = state.activeIndex;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      nextIndex = state.activeIndex === -1 ? 0 : Math.min(state.activeIndex + 1, state.items.length - 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      nextIndex = state.activeIndex === -1 ? state.items.length - 1 : Math.max(state.activeIndex - 1, 0);
    } else if (event.key === "Home") {
      event.preventDefault();
      nextIndex = 0;
    } else if (event.key === "End") {
      event.preventDefault();
      nextIndex = state.items.length - 1;
    } else if (["Enter", " "].includes(event.key)) {
      event.preventDefault();
      if (state.activeIndex < 0) return;
      state.items[state.activeIndex].click();
      afterActivate?.();
      return;
    } else {
      return;
    }
    if (nextIndex !== state.activeIndex) revealItem(state, nextIndex);
    return true;
  }
  function toggleItem(menuItem) {
    if (menuItem.getAttribute("role") === "menuitemcheckbox") {
      menuItem.setAttribute("aria-checked", menuItem.getAttribute("aria-checked") !== "true");
    } else if (menuItem.getAttribute("role") === "menuitemradio") {
      const groupSelector = '[role="group"], [role="menu"]';
      const group = menuItem.closest(groupSelector);
      group?.querySelectorAll('[role="menuitemradio"]').forEach((item) => {
        if (item.closest(groupSelector) === group) item.setAttribute("aria-checked", item === menuItem ? "true" : "false");
      });
    }
  }

  // src/js/internal/menu-panel.js
  function available(element) {
    return !isDisabled(element) && !element.closest('[hidden], [inert], [aria-hidden="true"]') && element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
  }
  function getItems(menu) {
    return Array.from(menu.querySelectorAll('[role^="menuitem"]')).filter((item) => item.closest('[role="menu"]') === menu && available(item));
  }
  function guardMenuClick(event) {
    const item = event.target.closest('[role^="menuitem"]');
    if (!item || item.closest('[role="menu"]') !== event.currentTarget || available(item)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function selectMenuItem(menu, event) {
    const item = event.target.closest('[role^="menuitem"]');
    if (!item || item.closest('[role="menu"]') !== menu) return false;
    if (!available(item)) {
      event.preventDefault();
      return false;
    }
    toggleItem(item);
    return true;
  }
  function ownsMenuKey(menu, target) {
    if (!menu) return false;
    if (target === menu) return true;
    const item = target.closest('[role^="menuitem"]');
    return item && !target.isContentEditable && menu.contains(item) && target.closest('[role="menu"], dialog[open], input, textarea, select') === menu;
  }
  function activatePanel(menu, onSelect, initialSelection) {
    const controller = new AbortController();
    const { signal } = controller;
    const state = { menu, popover: menu, items: [], activeIndex: -1 };
    let pointerSelection = false;
    function refresh() {
      const previous = state.items[state.activeIndex];
      setActiveItem(state, -1);
      state.items = getItems(menu);
      setActiveItem(state, state.items.indexOf(previous));
    }
    refresh();
    if (state.items.length && initialSelection) {
      setActiveItem(state, initialSelection === "last" ? state.items.length - 1 : 0);
    }
    menu.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || !ownsMenuKey(menu, event.target)) return;
      refresh();
      if (event.target !== menu) {
        setActiveItem(state, state.items.indexOf(event.target.closest('[role^="menuitem"]')));
        menu.focus({ preventScroll: true });
      }
      if (handleItemKey(state, event)) pointerSelection = false;
    }, { signal });
    menu.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch") return;
      const index = state.items.indexOf(event.target.closest('[role^="menuitem"]'));
      if (index === -1 && !pointerSelection) return;
      pointerSelection = index !== -1;
      if (index !== state.activeIndex) setActiveItem(state, index);
    }, { signal });
    menu.addEventListener("pointerleave", () => {
      if (pointerSelection) setActiveItem(state, -1);
      pointerSelection = false;
    }, { signal });
    menu.addEventListener("click", guardMenuClick, { capture: true, signal });
    menu.addEventListener("auxclick", guardMenuClick, { capture: true, signal });
    menu.addEventListener("click", (event) => {
      if (selectMenuItem(menu, event)) onSelect();
    }, { signal });
    menu.focus({ preventScroll: true });
    return {
      refresh,
      destroy() {
        controller.abort();
        setActiveItem(state, -1);
      }
    };
  }

  // src/js/menubar.js
  function init(root) {
    if (root.dataset.menubarInitialized) return;
    const controller = new AbortController();
    const { signal } = controller;
    let panels = /* @__PURE__ */ new Map();
    let current;
    let openTrigger;
    let session;
    function select(trigger) {
      if (current) current.tabIndex = -1;
      current = trigger;
      if (current) current.tabIndex = 0;
    }
    function close(restoreFocus = true) {
      if (!openTrigger) return;
      const trigger = openTrigger;
      const panel = panels.get(trigger);
      openTrigger = null;
      session?.destroy();
      session = null;
      if (restoreFocus && available(trigger) && (panel.contains(document.activeElement) || document.activeElement === document.body)) {
        trigger.focus({ preventScroll: true });
      }
      trigger.setAttribute("aria-expanded", "false");
      panel.setAttribute("aria-hidden", "true");
      panel.inert = true;
    }
    function refresh() {
      const next = /* @__PURE__ */ new Map();
      for (const wrapper of root.children) {
        const trigger = wrapper.querySelector(':scope > button[role="menuitem"]');
        const panel = wrapper.querySelector(':scope > [data-popover][role="menu"]');
        if (!trigger || !panel?.id || trigger.getAttribute("aria-controls") !== panel.id) continue;
        next.set(trigger, panel);
      }
      const needsFocus = openTrigger && (root.contains(document.activeElement) || document.activeElement === document.body);
      const lostOpen = openTrigger && (next.get(openTrigger) !== panels.get(openTrigger) || !available(openTrigger));
      if (lostOpen) close(false);
      panels = next;
      for (const [trigger, panel] of panels) {
        trigger.tabIndex = -1;
        const open = trigger === openTrigger;
        trigger.setAttribute("aria-expanded", String(open));
        panel.setAttribute("aria-hidden", String(!open));
        panel.inert = !open;
        panel.tabIndex = -1;
      }
      const visible = [...panels.keys()].filter(available);
      const eligible = available(root) ? visible : [...panels.keys()].filter((trigger) => !isDisabled(trigger) && [trigger, trigger.parentElement].every((el) => !el.matches('[hidden], [inert], [aria-hidden="true"]') && getComputedStyle(el).display !== "none"));
      select(eligible.includes(current) ? current : eligible[0]);
      if (lostOpen && needsFocus) current?.focus({ preventScroll: true });
      session?.refresh();
    }
    function show(trigger, initial) {
      if (!available(trigger)) return;
      if (openTrigger === trigger) return;
      close(false);
      select(trigger);
      document.dispatchEvent(new CustomEvent("basecoat:popover", { detail: { source: root } }));
      openTrigger = trigger;
      const panel = panels.get(trigger);
      panel.inert = false;
      panel.setAttribute("aria-hidden", "false");
      trigger.setAttribute("aria-expanded", "true");
      session = activatePanel(panel, () => close(), initial);
    }
    const triggerFor = (node) => {
      const trigger = node.closest('button[role="menuitem"]');
      return panels.has(trigger) ? trigger : null;
    };
    root.addEventListener("focusin", (event) => {
      const trigger = triggerFor(event.target);
      if (trigger && available(trigger)) select(trigger);
    }, { signal });
    root.addEventListener("click", (event) => {
      const trigger = triggerFor(event.target);
      if (!trigger || !available(trigger)) return;
      if (openTrigger === trigger) close();
      else show(trigger, event.detail === 0 ? "first" : null);
    }, { signal });
    root.addEventListener("pointerover", (event) => {
      const trigger = triggerFor(event.target);
      if (event.pointerType === "mouse" && openTrigger && trigger) show(trigger, null);
    }, { signal });
    root.addEventListener("keydown", (event) => {
      if (event.defaultPrevented) return;
      const trigger = triggerFor(event.target);
      if (!trigger && !ownsMenuKey(panels.get(openTrigger), event.target)) return;
      if (openTrigger && event.key === "Tab") {
        close();
        return;
      }
      if (openTrigger && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (trigger && ["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        show(trigger, event.key === "ArrowUp" ? "last" : "first");
        return;
      }
      const triggers = [...panels.keys()].filter(available);
      if (!triggers.length) return;
      let index = triggers.indexOf(trigger || openTrigger);
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        const forward = event.key === "ArrowRight" !== (getComputedStyle(root).direction === "rtl");
        if (index < 0 && !forward) index = 0;
        index = (index + (forward ? 1 : -1) + triggers.length) % triggers.length;
      } else if (trigger && event.key === "Home") index = 0;
      else if (trigger && event.key === "End") index = triggers.length - 1;
      else return;
      event.preventDefault();
      if (openTrigger) show(triggers[index], "first");
      else triggers[index].focus({ preventScroll: true });
    }, { signal });
    const dismissOutside = (event) => {
      if (openTrigger && !root.contains(event.target)) close(false);
    };
    document.addEventListener("pointerdown", dismissOutside, { signal, capture: true });
    document.addEventListener("focusin", dismissOutside, { signal });
    document.addEventListener("basecoat:popover", (event) => {
      if (!root.contains(event.detail.source)) close(false);
    }, { signal });
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "hidden", "aria-controls", "id"] });
    for (let fieldset = root.closest("fieldset"); fieldset; fieldset = fieldset.parentElement?.closest("fieldset")) {
      observer.observe(fieldset, { attributes: true, attributeFilter: ["disabled"] });
    }
    root.close = () => close();
    root.refresh = refresh;
    root._destroy = () => {
      observer.disconnect();
      close(false);
      controller.abort();
      delete root.close;
      delete root.refresh;
    };
    root.dataset.menubarInitialized = "true";
    root.dispatchEvent(new CustomEvent("basecoat:initialized"));
  }
  window.basecoat?.register("menubar", { selector: ".menubar:not([data-menubar-initialized])", init });
})();
