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

  // src/js/dropdown-menu.js
  (() => {
    const states = /* @__PURE__ */ new WeakMap();
    const getElements = (root) => {
      const trigger = root.querySelector(":scope > button");
      const popover = root.querySelector(":scope > [data-popover]");
      const menu = popover ? popover.querySelector('[role="menu"]') : null;
      return { trigger, popover, menu };
    };
    const refreshDropdownMenu = (root) => {
      const state = states.get(root);
      if (!state) return;
      const elements = getElements(root);
      if (!elements.trigger || !elements.popover || !elements.menu) {
        const missing = [];
        if (!elements.trigger) missing.push("trigger");
        if (!elements.popover) missing.push("popover");
        if (!elements.menu) missing.push("menu");
        console.error(`Dropdown menu refresh failed. Missing element(s): ${missing.join(", ")}`, root);
        return;
      }
      const previous = state.items[state.activeIndex];
      if (state.menu) setActiveItem(state, -1);
      Object.assign(state, elements);
      state.items = getItems(state.menu);
      setActiveItem(state, state.items.indexOf(previous));
    };
    const closePopover = (state, focusOnTrigger = true) => {
      if (state.trigger.getAttribute("aria-expanded") === "false") return;
      state.trigger.setAttribute("aria-expanded", "false");
      state.search = "";
      state.popover.setAttribute("aria-hidden", "true");
      state.pointerSelection = false;
      if (focusOnTrigger) state.trigger.focus();
      setActiveItem(state, -1);
    };
    const openPopover = (root, state, initialSelection) => {
      document.dispatchEvent(new CustomEvent("basecoat:popover", { detail: { source: root } }));
      state.pointerSelection = false;
      state.trigger.setAttribute("aria-expanded", "true");
      state.popover.setAttribute("aria-hidden", "false");
      root.refresh();
      state.menu.focus({ preventScroll: true });
      if (initialSelection && state.items.length > 0) {
        setActiveItem(state, initialSelection === "last" ? state.items.length - 1 : 0);
      }
    };
    const initDropdownMenu = (root) => {
      if (root.dataset.dropdownMenuInitialized) return;
      const state = { activeIndex: -1, items: [] };
      states.set(root, state);
      root.refresh = () => refreshDropdownMenu(root);
      refreshDropdownMenu(root);
      if (!state.trigger || !state.popover || !state.menu) {
        states.delete(root);
        delete root.refresh;
        return;
      }
      if (!state.menu.hasAttribute("tabindex")) state.menu.setAttribute("tabindex", "-1");
      root.open = (initialSelection) => openPopover(root, state, initialSelection === "last" ? "last" : "first");
      root.close = (focusOnTrigger = true) => closePopover(state, focusOnTrigger);
      root.toggle = () => state.trigger.getAttribute("aria-expanded") === "true" ? root.close() : root.open();
      const handleTriggerClick = (event) => {
        if (state.trigger.getAttribute("aria-expanded") === "true") root.close();
        else openPopover(root, state, event.detail === 0 ? "first" : false);
      };
      const handleKeydown = (event) => {
        const isExpanded = state.trigger.getAttribute("aria-expanded") === "true";
        if (event.key === "Escape") {
          if (!isExpanded || event.defaultPrevented) return;
          const dialog = event.target.closest("dialog[open]");
          if (dialog && root.contains(dialog) && dialog.matches(":modal")) return;
          event.preventDefault();
          event.stopPropagation();
          root.close();
          return;
        }
        if (isExpanded && event.target !== state.trigger && !ownsMenuKey(state.menu, event.target)) return;
        if (isExpanded && event.key === "Tab") {
          state.trigger.focus({ preventScroll: true });
          root.close(false);
          return;
        }
        if (!isExpanded) {
          if (event.target !== state.trigger) return;
          if (["Enter", " "].includes(event.key)) {
            event.preventDefault();
            root.open();
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            root.open("first");
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            root.open("last");
          }
          return;
        }
        root.refresh();
        if (event.target !== state.menu && event.target !== state.trigger) {
          setActiveItem(state, state.items.indexOf(event.target.closest('[role^="menuitem"]')));
          state.menu.focus({ preventScroll: true });
        }
        if (handleItemKey(state, event, root.close)) state.pointerSelection = false;
      };
      const handleMenuMousemove = (event) => {
        const menuItem = event.target.closest('[role^="menuitem"]');
        if (menuItem && !isDisabled(menuItem) && state.items.includes(menuItem)) {
          const index = state.items.indexOf(menuItem);
          state.pointerSelection = true;
          if (index !== state.activeIndex) setActiveItem(state, index);
        }
      };
      const handleMenuMouseleave = () => {
        if (state.pointerSelection) setActiveItem(state, -1);
        state.pointerSelection = false;
      };
      const handleMenuClick = (event) => {
        if (selectMenuItem(state.menu, event)) root.close();
      };
      const handleDocumentClick = (event) => {
        if (!root.contains(event.target)) root.close(false);
      };
      const handleDocumentPopover = (event) => {
        if (!root.contains(event.detail.source)) root.close(false);
      };
      state.trigger.addEventListener("click", handleTriggerClick);
      root.addEventListener("keydown", handleKeydown);
      state.menu.addEventListener("mousemove", handleMenuMousemove);
      state.menu.addEventListener("mouseleave", handleMenuMouseleave);
      state.menu.addEventListener("click", handleMenuClick);
      state.menu.addEventListener("click", guardMenuClick, true);
      state.menu.addEventListener("auxclick", guardMenuClick, true);
      document.addEventListener("click", handleDocumentClick);
      document.addEventListener("basecoat:popover", handleDocumentPopover);
      root._destroy = () => {
        closePopover(state, false);
        state.trigger.removeEventListener("click", handleTriggerClick);
        root.removeEventListener("keydown", handleKeydown);
        state.menu.removeEventListener("mousemove", handleMenuMousemove);
        state.menu.removeEventListener("mouseleave", handleMenuMouseleave);
        state.menu.removeEventListener("click", handleMenuClick);
        state.menu.removeEventListener("click", guardMenuClick, true);
        state.menu.removeEventListener("auxclick", guardMenuClick, true);
        document.removeEventListener("click", handleDocumentClick);
        document.removeEventListener("basecoat:popover", handleDocumentPopover);
        states.delete(root);
        delete root.refresh;
        delete root.open;
        delete root.close;
        delete root.toggle;
      };
      state.trigger.setAttribute("aria-expanded", "false");
      state.popover.setAttribute("aria-hidden", "true");
      root.dataset.dropdownMenuInitialized = "true";
      root.dispatchEvent(new CustomEvent("basecoat:initialized"));
    };
    if (window.basecoat) {
      window.basecoat.register("dropdown-menu", {
        selector: ".dropdown-menu:not([data-dropdown-menu-initialized])",
        init: initDropdownMenu,
        refresh: refreshDropdownMenu
      });
    }
  })();
})();
