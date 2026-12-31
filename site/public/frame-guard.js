// Loaded first on every page. The Content-Security-Policy is a <meta> (GitHub Pages sends no headers), and a meta
// policy cannot carry frame-ancestors, so this blanks the page when another site frames it.
if (window.top !== window.self) {
  document.documentElement.hidden = true;
  document.addEventListener("DOMContentLoaded", () => document.body.replaceChildren());
}
