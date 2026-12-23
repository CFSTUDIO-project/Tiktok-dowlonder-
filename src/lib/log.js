export function redact(value) {
  return String(value ?? "")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[tautan disembunyikan]")
    .replace(/(x-tikwmapi-key|authorization|cookie|api[_ -]?key|token|secret)\s*[:=]\s*[^\s,;]+/gi, "$1=[disembunyikan]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
}

export function log(message, level = "info") {
  const list = document.getElementById("logList");
  if (!list) return;
  const item = document.createElement("li");
  item.dataset.level = level;
  const time = document.createElement("time");
  time.textContent = new Date().toLocaleTimeString("id-ID", { hour12: false });
  const text = document.createElement("span");
  text.textContent = redact(message);
  item.append(time, text);
  list.append(item);
  while (list.children.length > 120) list.firstElementChild.remove();
  list.scrollTop = list.scrollHeight;
}
