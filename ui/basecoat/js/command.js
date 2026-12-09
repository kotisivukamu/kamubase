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

  // src/js/internal/menu-panel.js
  function available(element) {
    return !isDisabled(element) && !element.closest('[hidden], [inert], [aria-hidden="true"]') && element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
  }

  // src/js/command.js
  (() => {
    const itemSelector = '[role="option"], [role="menuitem"]';
    const states = /* @__PURE__ */ new WeakMap();
    const selectable = (item) => item.dataset.disabled !== "true" && available(item);
    const getElements = (container) => ({
      input: container.querySelector("header input"),
      menu: container.querySelector('[role="listbox"], [role="menu"]')
    });
    const scrollItemIntoMenu = (state, item) => {
      const itemRect = item.getBoundingClientRect();
      const menuRect = state.menu.getBoundingClientRect();
      if (itemRect.top < menuRect.top) {
        state.menu.scrollTop -= menuRect.top - itemRect.top;
      } else if (itemRect.bottom > menuRect.bottom) {
        state.menu.scrollTop += itemRect.bottom - menuRect.bottom;
      }
    };
    const setActiveItem2 = (state, item) => {
      state.active?.classList.remove("active");
      state.active = item;
      if (item) {
        item.classList.add("active");
        state.input.setAttribute("aria-activedescendant", ensureId(item, "basecoat-command-option"));
      } else {
        state.input.removeAttribute("aria-activedescendant");
      }
    };
    const filterItems = (state) => {
      if (!state.manualFilter) {
        const term = state.input.value.trim().toLowerCase();
        for (const item of state.items) {
          const text = (item.dataset.filter || item.textContent).trim().toLowerCase();
          const keywords = (item.dataset.keywords || "").toLowerCase().split(/[\s,]+/).filter(Boolean);
          const matches = item.hasAttribute("data-force") || text.includes(term) || keywords.some((word) => word.includes(term));
          item.setAttribute("aria-hidden", String(!matches));
        }
      }
      setActiveItem2(state, state.items.find(selectable));
      if (state.active && !state.manualFilter) scrollItemIntoMenu(state, state.active);
    };
    const refreshCommand = (container) => {
      const state = states.get(container);
      if (!state) return;
      const elements = getElements(container);
      if (!elements.input || !elements.menu) {
        const missing = [];
        if (!elements.input) missing.push("input");
        if (!elements.menu) missing.push("menu");
        console.error(`Command component refresh failed. Missing element(s): ${missing.join(", ")}`, container);
        return;
      }
      Object.assign(state, elements);
      state.items = Array.from(state.menu.querySelectorAll(itemSelector));
      for (const item of state.items) {
        if (item.matches("a[href], button, [tabindex]")) item.tabIndex = -1;
      }
      state.manualFilter = container.dataset.filter === "manual";
      filterItems(state);
    };
    const handleKeyNavigation = (event, state) => {
      if (!["ArrowDown", "ArrowUp", "Enter", "Home", "End"].includes(event.key)) return;
      if (event.key === "Enter") {
        event.preventDefault();
        if (state.active && selectable(state.active)) state.active.click();
        else setActiveItem2(state, state.items.find(selectable));
        return;
      }
      const visibleItems = state.items.filter(selectable);
      if (!visibleItems.length) {
        setActiveItem2(state, null);
        return;
      }
      event.preventDefault();
      const currentVisibleIndex = visibleItems.indexOf(state.active);
      let nextVisibleIndex = currentVisibleIndex;
      if (event.key === "ArrowDown" && currentVisibleIndex < visibleItems.length - 1) nextVisibleIndex = currentVisibleIndex + 1;
      if (event.key === "ArrowUp") nextVisibleIndex = currentVisibleIndex > 0 ? currentVisibleIndex - 1 : 0;
      if (event.key === "Home") nextVisibleIndex = 0;
      if (event.key === "End") nextVisibleIndex = visibleItems.length - 1;
      if (nextVisibleIndex !== currentVisibleIndex) {
        const newActiveItem = visibleItems[nextVisibleIndex];
        setActiveItem2(state, newActiveItem);
        scrollItemIntoMenu(state, newActiveItem);
      }
    };
    const initCommand = (container) => {
      if (container.dataset.commandInitialized) return;
      const state = {};
      states.set(container, state);
      container.refresh = () => refreshCommand(container);
      const elements = getElements(container);
      if (!elements.input || !elements.menu) {
        const missing = [];
        if (!elements.input) missing.push("input");
        if (!elements.menu) missing.push("menu");
        console.error(`Command component initialization failed. Missing element(s): ${missing.join(", ")}`, container);
        states.delete(container);
        delete container.refresh;
        return;
      }
      Object.assign(state, elements);
      const handleInput = () => filterItems(state);
      const handleInputKeydown = (event) => handleKeyNavigation(event, state);
      const handleFocus = () => {
        if (!state.active || !selectable(state.active)) setActiveItem2(state, state.items.find(selectable));
      };
      const handleMenuMousemove = (event) => {
        const item = event.target.closest(itemSelector);
        if (item && item !== state.active && state.items.includes(item) && selectable(item)) setActiveItem2(state, item);
      };
      const cancelUnavailable = (event) => {
        const item = event.target.closest(itemSelector);
        if (item && !selectable(item)) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      };
      const handleMenuClick = (event) => {
        const clickedItem = event.target.closest(itemSelector);
        if (clickedItem && state.items.includes(clickedItem)) {
          const dialog = container.closest("dialog.command-dialog");
          if (dialog && !clickedItem.hasAttribute("data-keep-command-open")) dialog.close();
        }
      };
      state.input.addEventListener("focus", handleFocus);
      state.input.addEventListener("input", handleInput);
      state.input.addEventListener("keydown", handleInputKeydown);
      state.menu.addEventListener("mousemove", handleMenuMousemove);
      state.menu.addEventListener("click", cancelUnavailable, true);
      state.menu.addEventListener("auxclick", cancelUnavailable, true);
      state.menu.addEventListener("click", handleMenuClick);
      container._destroy = () => {
        state.input.removeEventListener("focus", handleFocus);
        state.input.removeEventListener("input", handleInput);
        state.input.removeEventListener("keydown", handleInputKeydown);
        state.menu.removeEventListener("mousemove", handleMenuMousemove);
        state.menu.removeEventListener("click", cancelUnavailable, true);
        state.menu.removeEventListener("auxclick", cancelUnavailable, true);
        state.menu.removeEventListener("click", handleMenuClick);
        states.delete(container);
        delete container.refresh;
      };
      refreshCommand(container);
      container.dataset.commandInitialized = "true";
      container.dispatchEvent(new CustomEvent("basecoat:initialized"));
    };
    if (window.basecoat) {
      window.basecoat.register("command", {
        selector: ".command:not([data-command-initialized])",
        init: initCommand,
        refresh: refreshCommand
      });
    }
  })();
})();
