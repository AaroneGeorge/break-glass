// The docs pages' shared frame, put in at build time (and by the dev server): the top bar, the left sidebar, the
// "On this page" list built from the page's own h2 headings, and the previous/next links. Each page's source holds
// only its own content between the markers, so the pages stay plain HTML with no script needed to read them.
import { relative, dirname, resolve } from "node:path";
import type { Plugin } from "vite";

type Item = { path: string; title: string };
type Group = { title: string; items: Item[] };

/** Every docs page, in reading order. `path` is the folder under site/ ("" is the home page). */
export const NAV: Group[] = [
  {
    title: "Get started",
    items: [
      { path: "", title: "Overview" },
      { path: "quick-start", title: "Quick start" },
      { path: "install", title: "Install the SDK" },
    ],
  },
  {
    title: "Guides",
    items: [
      { path: "protect", title: "Protect a pool" },
      { path: "report", title: "Report a bug" },
    ],
  },
  {
    title: "Reference",
    items: [
      { path: "sdk", title: "SDK reference" },
      { path: "cli", title: "CLI reference" },
      { path: "contracts", title: "Contracts and deployment" },
      { path: "security", title: "Security" },
    ],
  },
];

const REPO = "https://github.com/AaroneGeorge/break-glass";
const ROOT = resolve(import.meta.dirname, "..");
const pages = NAV.flatMap((g) => g.items);

/** The input map for Rollup: one HTML entry per docs page. */
export function docsInputs(): Record<string, string> {
  return Object.fromEntries(pages.map((p) => [p.path ? `docs-${p.path}` : "docs", resolve(ROOT, p.path, "index.html")]));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

function frame(file: string, html: string): string {
  const here = relative(ROOT, dirname(file)).replace(/\\/g, "/"); // "" for the home page, "install" for install/
  const page = pages.find((p) => p.path === here);
  if (!page) return html;
  const up = here ? "../".repeat(here.split("/").length) : "./";
  const href = (p: string) => (p ? `${up}${p}/` : up);
  const logo = `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><rect x="1.5" y="1.5" width="19" height="19" rx="4" fill="none" stroke="currentColor" stroke-width="2" /><polyline points="13,4 10,10 14,12 9,19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /></svg>`;
  const header = `<header class="d-top">
    <button class="d-menu" id="d-menu" type="button" aria-controls="d-side" aria-expanded="false"><span class="d-menu-icon" aria-hidden="true"></span><span class="sr-only">Menu</span></button>
    <a class="d-logo" href="${up}">${logo}<span class="d-brand">break glass</span><span class="d-docs">Docs</span></a>
    <nav class="d-top-links" aria-label="Site">
      <a class="d-play" href="${up}demo/">Playground</a>
      <a href="${REPO}" rel="noopener">GitHub</a>
    </nav>
  </header>`;
  const groups = NAV.map(
    (g) => `<li class="d-group"><p class="d-group-title">${esc(g.title)}</p><ul>${g.items
      .map((i) => `<li><a href="${href(i.path)}"${i.path === here ? ' aria-current="page"' : ""}>${esc(i.title)}</a></li>`)
      .join("")}</ul></li>`,
  ).join("");
  const sidebar = `<nav class="d-side" id="d-side" aria-label="Docs">
      <ul class="d-nav">${groups}<li class="d-group"><p class="d-group-title">Try it</p><ul><li><a href="${up}demo/">Playground (live demo)</a></li></ul></li></ul>
    </nav>`;
  const heads = [...html.matchAll(/<h2 id="([\w-]+)"[^>]*>([\s\S]*?)<\/h2>/g)];
  const toc = heads.length
    ? `<aside class="d-toc" aria-labelledby="d-toc-title"><p class="d-toc-title" id="d-toc-title">On this page</p><ul>${heads
        .map((m) => `<li><a href="#${m[1]}">${esc(textOf(m[2]))}</a></li>`)
        .join("")}</ul></aside>`
    : "";
  const i = pages.indexOf(page);
  const prev = pages[i - 1], next = pages[i + 1] ?? { path: "demo", title: "Playground" };
  const pager = `<nav class="d-pager" aria-label="Previous and next page">${
    prev ? `<a class="d-prev" href="${href(prev.path)}"><span>Previous</span>${esc(prev.title)}</a>` : "<span></span>"
  }<a class="d-next" href="${href(next.path)}"><span>Next</span>${esc(next.title)}</a></nav>`;
  const edit = `<p class="d-edit"><a href="${REPO}/blob/main/site/${here ? here + "/" : ""}index.html" rel="noopener">This page's source on GitHub</a></p>`;
  return html
    .replace("<!--docs:header-->", header)
    .replace("<!--docs:sidebar-->", sidebar)
    .replace("<!--docs:toc-->", toc)
    .replace("<!--docs:pager-->", pager + edit);
}

export function docsLayout(): Plugin {
  return {
    name: "bg-docs-layout",
    transformIndexHtml: { order: "pre", handler: (html, ctx) => frame(ctx.filename, html) },
  };
}
