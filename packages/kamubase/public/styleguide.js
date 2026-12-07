// The style guide's demo buttons (only the style guide loads this).
document.addEventListener("click", (event) => {
  const button = event.target instanceof Element && event.target.closest("[data-sg-toast]");
  if (button) window.kb.toast(button.dataset.sgToast, "success");
});
