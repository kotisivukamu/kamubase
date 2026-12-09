// The campaign page while a campaign is going out: reloads itself every few
// seconds so the counts move. Served from the instance (script-src 'self').
(() => {
  const el = document.querySelector("[data-news-refresh]");
  if (!el) return;
  const seconds = Number(el.getAttribute("data-news-refresh")) || 3;
  setTimeout(() => location.reload(), seconds * 1000);
})();
