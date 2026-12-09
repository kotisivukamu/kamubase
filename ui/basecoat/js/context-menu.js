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

  // src/js/context-menu.js
  function init(root) {
    if (root.dataset.contextMenuInitialized) return;
    const target = root.firstElementChild;
    const menu = target?.nextElementSibling;
    if (!menu?.matches('[role="menu"][popover="manual"]')) return;
    const buttonTarget = target.matches('button:not([role]), [role="button"]');
    const nativePopover = typeof menu.showPopover === "function";
    const controller = new AbortController();
    const { signal } = controller;
    let session;
    let openListeners;
    let invoker;
    let keyboardInvocation = false;
    function close(restoreFocus = true) {
      if (!session) return;
      const shouldRestore = restoreFocus && (menu.contains(document.activeElement) || document.activeElement === document.body);
      session.destroy();
      session = null;
      openListeners.abort();
      keyboardInvocation = false;
      if (buttonTarget) target.setAttribute("aria-expanded", "false");
      if (nativePopover && menu.matches(":popover-open")) menu.hidePopover();
      menu.hidden = true;
      if (shouldRestore && invoker?.isConnected) invoker.focus({ preventScroll: true });
    }
    function open(source, point) {
      close(false);
      invoker = source;
      document.dispatchEvent(new CustomEvent("basecoat:popover", { detail: { source: root } }));
      if (buttonTarget) target.setAttribute("aria-expanded", "true");
      menu.style.left = menu.style.top = menu.style.transformOrigin = "";
      menu.hidden = false;
      if (nativePopover) menu.showPopover();
      const anchor = source.getBoundingClientRect();
      const rtl = getComputedStyle(target).direction === "rtl";
      const x = point?.x ?? (rtl ? anchor.right : anchor.left);
      const y = point?.y ?? anchor.bottom;
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      const bounds = document.documentElement;
      let left = rtl ? x - width : x;
      if (left + width > bounds.clientWidth - 4) left = x - width;
      else if (left < 4) left = x;
      let top = y + height > bounds.clientHeight - 4 ? (point?.y ?? anchor.top) - height : y;
      left = Math.max(4, Math.min(left, bounds.clientWidth - width - 4));
      top = Math.max(4, Math.min(top, bounds.clientHeight - height - 4));
      let originX = 0;
      let originY = 0;
      if (!(nativePopover && menu.matches(":popover-open"))) {
        const rect = root.getBoundingClientRect();
        originX = rect.left + root.clientLeft;
        originY = rect.top + root.clientTop;
      }
      menu.style.left = `${left - originX}px`;
      menu.style.top = `${top - originY}px`;
      menu.style.transformOrigin = `${Math.max(0, Math.min(width, x - left))}px ${Math.max(0, Math.min(height, y - top))}px`;
      session = activatePanel(menu, () => close(), point ? null : "first");
      openListeners = new AbortController();
      const options = { signal: openListeners.signal };
      document.addEventListener("pointerdown", (event) => {
        keyboardInvocation = false;
        if (menu.contains(event.target)) return;
        if (target.contains(event.target)) {
          if (event.button === 2) return;
          if (event.button === 0) {
            const currentSession = session;
            document.addEventListener("click", (click) => {
              if (session === currentSession && !menu.contains(click.target)) close(false);
            }, { ...options, once: true });
            return;
          }
        }
        close(false);
      }, { ...options, capture: true });
      document.addEventListener("scroll", (event) => {
        if (!menu.contains(event.target)) close();
      }, { ...options, capture: true });
      window.addEventListener("resize", () => close(), options);
      document.addEventListener("focusin", (event) => {
        if (!root.contains(event.target)) close(false);
      }, options);
      document.addEventListener("basecoat:popover", (event) => {
        if (!root.contains(event.detail.source)) close(false);
      }, options);
    }
    function accepts(event) {
      return event.target.closest(".context-menu") === root && target.contains(event.target) && !event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [disabled], [aria-disabled="true"]');
    }
    root.addEventListener("contextmenu", (event) => {
      if (session && menu.contains(event.target)) {
        event.preventDefault();
        return;
      }
      if (!accepts(event)) return;
      event.preventDefault();
      if (keyboardInvocation) return;
      const focusable = event.target.closest("button, a[href], [tabindex]");
      open(focusable && target.contains(focusable) ? focusable : target, { x: event.clientX, y: event.clientY });
    }, { signal });
    root.addEventListener("keydown", (event) => {
      if (event.defaultPrevented) return;
      if ((event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) && accepts(event)) {
        event.preventDefault();
        open(event.target);
        keyboardInvocation = true;
      } else if (session && ownsMenuKey(menu, event.target)) {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (event.key === "Tab") close();
      }
    }, { signal });
    menu.setAttribute("tabindex", "-1");
    menu.hidden = true;
    if (buttonTarget) target.setAttribute("aria-expanded", "false");
    root.open = () => open(target);
    root.close = () => close();
    root.refresh = () => session?.refresh();
    root._destroy = () => {
      close(false);
      controller.abort();
      delete root.open;
      delete root.close;
      delete root.refresh;
    };
    root.dataset.contextMenuInitialized = "true";
    root.dispatchEvent(new CustomEvent("basecoat:initialized"));
  }
  window.basecoat?.register("context-menu", { selector: ".context-menu:not([data-context-menu-initialized])", init });
})();
