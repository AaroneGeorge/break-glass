// The docs pages' only script: a copy button on every code block, and the menu button that opens the sidebar on
// small screens. The pages read the same without it. No chain access, no keys, no network.
import "./docs.css";

for (const pre of document.querySelectorAll<HTMLPreElement>(".md pre")) {
  const code = pre.querySelector("code");
  if (!code) continue;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "copy";
  b.textContent = "Copy";
  b.setAttribute("aria-label", "Copy this code");
  b.addEventListener("click", async () => {
    const text = (code.textContent ?? "").replace(/\n$/, "");
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // no clipboard permission (an old browser, or not a secure context): select the text instead
      const r = document.createRange();
      r.selectNodeContents(code);
      const s = window.getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
    }
    b.textContent = ok ? "Copied" : "Selected";
    b.dataset.done = "";
    setTimeout(() => {
      b.textContent = "Copy";
      delete b.dataset.done;
    }, 1600);
  });
  pre.append(b);
}

const menu = document.getElementById("d-menu");
const side = document.getElementById("d-side");
if (menu && side) {
  const set = (open: boolean) => {
    document.body.classList.toggle("nav-open", open);
    menu.setAttribute("aria-expanded", String(open));
  };
  menu.addEventListener("click", () => set(!document.body.classList.contains("nav-open")));
  side.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("a")) set(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") set(false);
  });
}
