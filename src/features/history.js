/* "Terakhir dibuka": the last 30 links, kept only in this browser (localStorage). */
import { $, el, icon, proxyUrl, timeAgo } from "../lib/util.js";

const KEY = "tikdown:history:v1";
const MAX_ITEMS = 30;

const valid = (entry) => entry && typeof entry.url === "string" && typeof entry.title === "string";

function read() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(list) ? list.filter(valid) : [];
  } catch {
    return [];
  }
}

function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    // Storage full or blocked. Pictures are the biggest part, so drop them and try once more.
    try {
      localStorage.setItem(KEY, JSON.stringify(list.map((entry) => ({ ...entry, thumb: "" }))));
      return true;
    } catch {
      return false;
    }
  }
}

/** A tiny JPEG of the cover (72×96), read through our own proxy so the canvas is never tainted. */
async function makeThumb(coverUrl) {
  if (!coverUrl) return "";
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = proxyUrl(coverUrl, "cover", true);
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 72;
    canvas.height = 96;
    const context = canvas.getContext("2d");
    const scale = Math.max(72 / image.naturalWidth, 96 / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.drawImage(image, (72 - width) / 2, (96 - height) / 2, width, height);
    return canvas.toDataURL("image/jpeg", 0.6);
  } catch {
    return "";
  }
}

let onOpen = () => {};

function render() {
  const list = read();
  const section = $("#historySection");
  const container = $("#historyList");
  section.hidden = list.length === 0;
  container.replaceChildren();
  for (const entry of list) {
    const open = el("button", { class: "mini", type: "button", "aria-label": "Buka lagi: " + entry.title }, [icon("film"), el("span", { text: "Buka" })]);
    open.addEventListener("click", () => onOpen(entry.url));
    const remove = el("button", { class: "icon-button", type: "button", "aria-label": "Hapus dari riwayat: " + entry.title }, [icon("close")]);
    remove.addEventListener("click", () => {
      write(read().filter((item) => item.url !== entry.url));
      render();
    });
    const thumb = entry.thumb
      ? el("img", { class: "row-thumb", src: entry.thumb, alt: "", width: "44", height: "58" })
      : el("span", { class: "row-thumb", "aria-hidden": "true" });
    container.append(el("li", { class: "row" }, [
      thumb,
      el("div", { class: "row-main" }, [
        el("strong", { text: entry.title }),
        el("small", { text: [entry.author, timeAgo(entry.savedAt)].filter(Boolean).join(" · ") })
      ]),
      el("div", { class: "row-actions" }, [open, remove])
    ]));
  }
}

/** openLink(url) is called when someone taps "Buka" on a row. */
export function initHistory({ openLink }) {
  onOpen = openLink;
  $("#clearHistory").addEventListener("click", () => {
    try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
    render();
  });
  render();
}

/** Remembers a clip that was just analysed. The picture is added a moment later. */
export async function rememberClip(data, url) {
  const entry = {
    url,
    title: String(data.title || "Video TikTok").slice(0, 120),
    author: data.author?.username ? "@" + data.author.username : data.author?.name || "",
    savedAt: Date.now(),
    thumb: ""
  };
  const others = read().filter((item) => item.url !== url);
  write([entry, ...others].slice(0, MAX_ITEMS));
  render();
  const thumb = await makeThumb(data.cover || data.originCover);
  if (!thumb) return;
  const list = read();
  const index = list.findIndex((item) => item.url === url);
  if (index >= 0) {
    list[index].thumb = thumb;
    write(list);
    render();
  }
}
