// film/md2html.mjs: render a Markdown file of this repository as a plain dark page for the video (no network).
//   node film/md2html.mjs SRC.md OUT.html [--from "## Heading"] [--to "## Next heading"]
// Handles what the repository's docs use: headings, paragraphs, lists, tables, fenced code, `code`, **bold**, links.
// Every heading gets an id (lowercase words joined by "-"); a table gets the id of the heading above it plus "-table";
// the first paragraph that starts with **Result gets id "result".
import { readFileSync, writeFileSync } from "node:fs";
import { relative, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [src, out, ...rest] = process.argv.slice(2);
const opt = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let lines = readFileSync(src, "utf8").split("\n");
const from = opt("--from"), to = opt("--to");
if (from) { const i = lines.findIndex((l) => l.trim() === from); if (i < 0) throw new Error(`no ${from}`); lines = lines.slice(i); }
if (to) { const j = lines.findIndex((l, k) => k > 0 && l.trim() === to); if (j > 0) lines = lines.slice(0, j); }

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const slug = (s) => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function inline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_m, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a>$1</a>');
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i) => `<code>${esc(codes[+i])}</code>`);
}
const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

let html = "", i = 0, lastHeading = "doc", resultDone = false;
while (i < lines.length) {
  const l = lines[i];
  if (/^```/.test(l)) {
    const buf = []; i++;
    while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
    i++; html += `<pre><code>${esc(buf.join("\n"))}</code></pre>\n`; continue;
  }
  const h = /^(#{1,4})\s+(.*)$/.exec(l);
  if (h) { lastHeading = slug(h[2]); html += `<h${h[1].length} id="${lastHeading}">${inline(h[2])}</h${h[1].length}>\n`; i++; continue; }
  if (/^\|/.test(l) && /^\|[\s:|-]+\|$/.test((lines[i + 1] ?? "").trim())) {
    const head = cells(l); i += 2;
    const rows = [];
    while (i < lines.length && /^\|/.test(lines[i])) rows.push(cells(lines[i++]));
    html += `<table id="${lastHeading}-table"><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
      rows.map((r) => `<tr id="row-${slug(r[0])}">${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("") + `</tbody></table>\n`;
    continue;
  }
  if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
    const tag = /^\s*\d+\./.test(l) ? "ol" : "ul"; const items = [];
    while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
      let t = lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, "");
      while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) t += " " + lines[i++].trim();
      items.push(`<li>${inline(t)}</li>`);
    }
    html += `<${tag}>${items.join("")}</${tag}>\n`; continue;
  }
  if (!l.trim() || /^<!--/.test(l)) { i++; continue; }
  const buf = [];
  while (i < lines.length && lines[i].trim() && !/^(#|```|\|)/.test(lines[i])) buf.push(lines[i++]);
  const p = buf.join(" ");
  const id = !resultDone && /^\*\*Result/.test(p) ? ((resultDone = true), ' id="result"') : "";
  html += `<p${id}>${inline(p)}</p>\n`;
}

const font = (p) => "file://" + resolve(repo, "site/node_modules/@fontsource", p);
const page = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Inter;src:url(${font("inter/files/inter-latin-400-normal.woff2")})}
@font-face{font-family:Inter;font-weight:700;src:url(${font("inter/files/inter-latin-700-normal.woff2")})}
@font-face{font-family:JBM;src:url(${font("jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2")})}
html{background:#0d1117;scroll-behavior:auto}
body{margin:0;color:#e6edf3;font:16px/1.6 Inter,sans-serif}
.bar{position:sticky;top:0;background:#161b22;box-shadow:0 18px 0 #0d1117;border-bottom:1px solid #30363d;padding:14px 48px;font:15px JBM,monospace;color:#9da7b3;z-index:5}
.bar b{color:#e6edf3;font-weight:400}
main{max-width:1380px;margin:0 auto;padding:28px 48px 900px}
h1{font-size:34px;margin:10px 0 14px;border-bottom:1px solid #30363d;padding-bottom:10px}
h2{font-size:26px;margin:34px 0 12px;border-bottom:1px solid #30363d;padding-bottom:8px}
h3{font-size:20px}
code{font:0.88em JBM,monospace;background:#1f2630;padding:2px 6px;border-radius:5px}
pre{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:16px 20px}
pre code{background:none;padding:0;font-size:17px}
a{color:#58a6ff}
table{border-collapse:collapse;margin:14px 0 22px;font-size:14.5px;line-height:1.45}
th,td{border:1px solid #30363d;padding:7px 11px;vertical-align:top;text-align:left}
th{background:#161b22}
tr:nth-child(2n) td{background:#11161d}
table{width:100%}
td code{word-break:break-all}
#findings-table{table-layout:fixed;font-size:17.5px}
#findings-table th:nth-child(1){width:3.5%}#findings-table th:nth-child(2){width:7%}#findings-table th:nth-child(3){width:9%}#findings-table th:nth-child(4){width:38%}#findings-table th:nth-child(5){width:21%}#findings-table th:nth-child(6){width:16%}#findings-table th:nth-child(7){width:5.5%}
p#result{font-size:20px;background:#12261a;border:1px solid #2ea043;border-radius:8px;padding:12px 16px}
</style></head><body><div class="bar">break-glass / <b>${esc(relative(repo, resolve(src)))}</b></div><main>
${html}</main></body></html>`;
writeFileSync(out, page);
console.log(`wrote ${out}`);
