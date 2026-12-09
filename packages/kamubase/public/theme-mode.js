// Dark mode: puts the class "dark" on <html> when the system asks for a dark
// scheme, before the page is drawn (loaded in <head> without defer, from the
// instance itself), and follows a change. Basecoat's and kamubase's dark
// styles and a site theme's .dark block all key on that class. A choice made
// with basecoat.theme.set() (localStorage "themeMode") wins.
(() => {
  const root = document.documentElement;
  const media = matchMedia("(prefers-color-scheme: dark)");
  const stored = () => {
    try {
      return localStorage.getItem("themeMode");
    } catch {
      return null;
    }
  };
  const apply = () => {
    const mode = stored();
    root.classList.toggle("dark", mode ? mode === "dark" : media.matches);
  };
  apply();
  media.addEventListener("change", apply);
})();
