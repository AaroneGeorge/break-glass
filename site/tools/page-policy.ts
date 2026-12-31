// Vite plugin: the security policy of every built page (the docs pages and the demo). GitHub Pages sends no custom
// headers, so each page carries it at the top of <head>, before any script or stylesheet:
//   <meta http-equiv="Content-Security-Policy">  the policy in ../csp.txt
//   <meta name="referrer" content="no-referrer">  in place of the Referrer-Policy header
//   <script src="<base>frame-guard.js">           blanks a framed page, in place of frame-ancestors (not allowed in a meta policy)
// Build only: the dev server injects its own styles and client, which the policy would refuse.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

export const CSP = readFileSync(resolve(import.meta.dirname, "../csp.txt"), "utf8")
  .split("\n")
  .filter((l) => l.trim() && !l.startsWith("#"))
  .join(" ")
  .trim();

export function pagePolicy(): Plugin {
  let base = "/";
  return {
    name: "bg-page-policy",
    configResolved(c) {
      base = c.base;
    },
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        if (ctx.server) return html;
        const head = `<meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="${CSP.replace(/"/g, "&quot;")}" />
  <meta name="referrer" content="no-referrer" />
  <script src="${base}frame-guard.js"></script>`;
        if (!html.includes('<meta charset="utf-8" />')) throw new Error(`${ctx.path}: no <meta charset="utf-8" /> to put the policy after`);
        return html.replace('<meta charset="utf-8" />', head);
      },
    },
  };
}
