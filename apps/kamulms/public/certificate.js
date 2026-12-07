// The certificate page's print button. Served from the instance (script-src 'self').
document.querySelector("[data-lms-print]")?.addEventListener("click", () => window.print());
