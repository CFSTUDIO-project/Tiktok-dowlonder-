import { log } from "./log.js";

let toastTimer = null;
let hideTimer = null;

export function toast(message, type = "info") {
  const box = document.getElementById("toast");
  if (!box) return;
  // A modal <dialog> sits in the top layer, so the toast has to live inside it.
  const host = document.querySelector("dialog[open]") || document.body;
  if (box.parentElement !== host) host.append(box);
  box.textContent = message;
  box.dataset.type = type;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, type === "error" ? 7000 : 4200);
  if (type === "error") log(message, "error");
}

const dock = () => {
  const node = document.getElementById("progressDock");
  // Same reason as the toast: a modal <dialog> covers everything outside it.
  const host = document.querySelector("dialog[open]") || document.body;
  if (node && node.parentElement !== host) host.append(node);
  return node;
};

/** One honest progress bar: a percentage when we know it, a moving stripe when we don't. */
export const progress = {
  show(title, percent = null, detail = "") {
    const node = dock();
    if (!node) return;
    clearTimeout(hideTimer);
    node.hidden = false;
    node.dataset.state = "running";
    node.querySelector("strong").textContent = title;
    node.querySelector("small").textContent = detail;
    const known = Number.isFinite(percent);
    node.querySelector("b").textContent = known ? Math.round(percent) + "%" : "";
    node.querySelector(".meter").classList.toggle("is-unknown", !known);
    node.querySelector(".meter span").style.width = known ? Math.min(100, Math.max(0, percent)) + "%" : "";
  },
  done(title, detail = "") {
    this.show(title, 100, detail);
    const node = dock();
    if (node) node.dataset.state = "done";
    hideTimer = setTimeout(() => this.hide(), 3200);
  },
  hide() {
    const node = dock();
    if (node) node.hidden = true;
  }
};

/**
 * Tab behaviour for one [role=tablist]: click, arrow keys and the matching panels.
 * Returns select(tabId) so code can switch tabs too.
 */
export function initTabs(list, onSelect = () => {}) {
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const select = (tab, focus = false) => {
    for (const other of tabs) {
      const on = other === tab;
      other.setAttribute("aria-selected", String(on));
      other.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(other.getAttribute("aria-controls"));
      if (panel) panel.hidden = !on;
    }
    if (focus) tab.focus();
    onSelect(tab.id);
  };
  for (const tab of tabs) {
    tab.addEventListener("click", () => select(tab));
    tab.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const shown = tabs.filter((other) => !other.hidden);
      select(shown[(shown.indexOf(tab) + step + shown.length) % shown.length], true);
    });
  }
  return (id) => {
    const tab = tabs.find((other) => other.id === id);
    if (tab) select(tab);
  };
}
