const host = document.createElement("div");
host.id = "tikdown-smart-lyrics";
host.style.display = "contents";
const navHost = document.querySelector(".topbar-right") || document.body;
navHost.append(host);
const shadow = host.attachShadow({ mode: "open" });

const css = [
":host{all:initial;color-scheme:dark;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}",
"*,*::before,*::after{box-sizing:border-box}",
".launcher{display:inline-flex;align-items:center;gap:7px;min-height:36px;padding:0 12px;border:1px solid rgba(255,255,255,.13);border-radius:9px;background:linear-gradient(135deg,rgba(237,51,78,.18),rgba(255,255,255,.035));color:#f4e9eb;font:700 10px/1 Arial,sans-serif;letter-spacing:.035em;cursor:pointer;transition:transform .2s,border-color .2s,background .2s;touch-action:manipulation}",
".launcher:hover{transform:translateY(-1px);border-color:rgba(255,116,139,.55);background:rgba(237,51,78,.17)}.launcher svg{width:15px;height:15px;fill:none;stroke:#ff8b9d;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}",
".veil{position:fixed;inset:0;z-index:10050;display:grid;place-items:center;padding:clamp(0px,2vw,22px);background:rgba(5,6,9,.84);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);opacity:0;transition:opacity .24s ease}.veil[hidden]{display:none}.veil.open{opacity:1}",
".studio{width:min(1420px,100%);height:min(920px,100%);min-height:0;display:flex;flex-direction:column;overflow:hidden;border:1px solid rgba(255,255,255,.12);border-radius:18px;background:#111216;box-shadow:0 35px 110px rgba(0,0,0,.55);transform:translateY(12px) scale(.99);transition:transform .28s cubic-bezier(.2,.8,.2,1)}.open .studio{transform:translateY(0) scale(1)}",
".bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;border-bottom:1px solid rgba(255,255,255,.075);background:linear-gradient(90deg,rgba(255,255,255,.035),transparent)}.brand{display:flex;align-items:center;gap:11px;min-width:0}.mark{width:34px;height:34px;display:grid;place-items:center;border:1px solid rgba(255,98,122,.3);border-radius:10px;background:rgba(237,51,78,.09);color:#ff8497}.mark svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}.brand strong{display:block;color:#f0eff2;font-size:12px;letter-spacing:.08em}.brand small{display:block;margin-top:3px;color:#757681;font:9px/1.2 ui-monospace,monospace;letter-spacing:.1em}.bar-actions{display:flex;align-items:center;gap:9px}.status{display:inline-flex;align-items:center;gap:7px;padding:7px 9px;border:1px solid rgba(255,255,255,.08);border-radius:30px;color:#a5a6af;font:9px ui-monospace,monospace}.dot{width:6px;height:6px;border-radius:50%;background:#777;box-shadow:0 0 10px currentColor}.status[data-state=ready] .dot{background:#80c99b}.status[data-state=working] .dot{background:#e6b86b}.status[data-state=error] .dot{background:#ec697c}.close{width:35px;height:35px;display:grid;place-items:center;border:1px solid rgba(255,255,255,.1);border-radius:9px;background:rgba(255,255,255,.035);color:#c7c7ce;font-size:21px;cursor:pointer}",
".content{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(310px,.8fr);gap:14px;min-height:0;flex:1;padding:15px;overflow:auto}.left,.right{display:flex;flex-direction:column;gap:12px;min-width:0}.card{border:1px solid rgba(255,255,255,.08);border-radius:13px;background:linear-gradient(145deg,rgba(255,255,255,.035),rgba(255,255,255,.014));overflow:hidden}.card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,.06)}.eyebrow{color:#888a95;font:9px ui-monospace,monospace;letter-spacing:.13em}.micro{color:#676974;font:9px ui-monospace,monospace}",
".stage-wrap{padding:13px;background:#0d0e12}.stage{position:relative;width:100%;aspect-ratio:16/9;display:grid;place-items:center;overflow:hidden;border-radius:8px;background:#fff;box-shadow:0 8px 28px rgba(0,0,0,.24)}canvas{display:block;width:100%;height:100%;object-fit:contain}.stage-corner{position:absolute;top:9px;left:10px;color:rgba(20,20,20,.24);font:8px ui-monospace,monospace;letter-spacing:.16em;pointer-events:none}.stage-corner.right{left:auto;right:10px}",
".transport{display:flex;align-items:center;gap:10px;padding:11px 13px}.play{width:36px;height:36px;display:grid;place-items:center;flex:0 0 auto;border:0;border-radius:50%;background:#ed3552;color:white;font-size:13px;box-shadow:0 5px 16px rgba(237,53,82,.23);cursor:pointer}.play:disabled{opacity:.35;cursor:not-allowed}.clock{width:87px;flex:0 0 auto;color:#c9c9d0;font:10px ui-monospace,monospace;font-variant-numeric:tabular-nums}.seek{width:100%;min-width:0;accent-color:#ec4963}.transport select,.field{border:1px solid rgba(255,255,255,.11);border-radius:7px;background:#18191f;color:#d9d9df;padding:8px;font-size:10px;outline:none}",
".source{padding:13px}.upload{display:flex;align-items:center;gap:11px;padding:12px;border:1px dashed rgba(255,255,255,.16);border-radius:10px;background:rgba(255,255,255,.018);cursor:pointer;transition:border-color .2s,background .2s}.upload:hover{border-color:rgba(255,109,130,.55);background:rgba(237,51,78,.045)}.upload input{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}.upload-icon{width:34px;height:34px;display:grid;place-items:center;border:1px solid rgba(237,51,78,.2);border-radius:8px;color:#ff8195;background:rgba(237,51,78,.07);font-size:17px}.upload-copy{min-width:0;flex:1}.upload-copy strong{display:block;color:#e7e6ea;font-size:11px}.upload-copy small{display:block;margin-top:4px;color:#777985;font-size:9px;line-height:1.5}.file-name{max-width:35%;overflow:hidden;color:#b8b8c1;font:9px ui-monospace,monospace;text-overflow:ellipsis;white-space:nowrap}.source-tools{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px}.hint{margin:0;color:#777985;font-size:9px;line-height:1.55}.ratio{display:flex;align-items:center;gap:7px;color:#999aa3;font-size:9px}.ratio select{max-width:110px}",
".section-body{padding:13px}.text-area{width:100%;min-height:128px;resize:vertical;padding:12px;border:1px solid rgba(255,255,255,.1);border-radius:9px;background:#0d0e12;color:#e7e6eb;font:12px/1.8 Georgia,serif;outline:none}.text-area:focus,.field:focus{border-color:rgba(239,84,108,.65);box-shadow:0 0 0 3px rgba(237,51,78,.07)}.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.btn{min-height:35px;padding:0 11px;border:1px solid rgba(255,255,255,.12);border-radius:8px;background:rgba(255,255,255,.035);color:#d4d4da;font-size:10px;font-weight:650;cursor:pointer;transition:.18s}.btn:hover:not(:disabled){border-color:rgba(255,255,255,.27);background:rgba(255,255,255,.07)}.btn:disabled{opacity:.38;cursor:not-allowed}.btn.primary{border-color:rgba(255,130,151,.26);background:linear-gradient(110deg,#a91f38,#d93653);color:#fff;box-shadow:0 7px 17px rgba(169,31,55,.16)}.btn.subtle{color:#f0a0ac;border-color:rgba(237,51,78,.2);background:rgba(237,51,78,.055)}",
".ai-note{margin:9px 0 0;padding:9px 10px;border-left:2px solid #bd8d4d;background:rgba(189,141,77,.06);color:#a9a4a0;font-size:9px;line-height:1.55}.progress{height:3px;margin-top:10px;overflow:hidden;border-radius:4px;background:rgba(255,255,255,.08)}.progress span{display:block;width:0;height:100%;background:#ed4560;transition:width .2s}",
".timeline{max-height:290px;overflow:auto;padding:7px}.empty{padding:22px 12px;color:#757783;text-align:center;font-size:10px;line-height:1.6}.cue{display:grid;grid-template-columns:25px minmax(0,1fr) 70px 70px;gap:7px;align-items:center;padding:8px 6px;border-bottom:1px solid rgba(255,255,255,.045);border-radius:6px;cursor:pointer}.cue:last-child{border-bottom:0}.cue.selected{background:rgba(237,51,78,.07)}.cue-index{color:#777984;font:9px ui-monospace,monospace}.cue-text{overflow:hidden;color:#d8d8de;font:11px/1.35 Georgia,serif;text-overflow:ellipsis;white-space:nowrap}.cue small{display:block;margin-bottom:3px;color:#696b76;font:7px ui-monospace,monospace;letter-spacing:.08em}.cue input{width:100%;min-width:0;padding:6px 5px;border:1px solid rgba(255,255,255,.08);border-radius:5px;background:#0c0d10;color:#bebfc7;font:9px ui-monospace,monospace}",
".export{padding:13px}.export-row{display:flex;align-items:center;justify-content:space-between;gap:10px}.export-row strong{color:#e8e7ec;font-size:10px}.export-row small{display:block;margin-top:4px;color:#777985;font-size:9px;line-height:1.5}.export .btn{min-height:42px}.foot{padding:10px 15px;border-top:1px solid rgba(255,255,255,.07);color:#696b76;font:8px/1.6 ui-monospace,monospace;text-align:center}",
".toast{position:absolute;z-index:4;left:50%;bottom:18px;max-width:calc(100% - 28px);padding:10px 13px;border:1px solid rgba(255,255,255,.13);border-radius:9px;background:#24252b;color:#e4e4e8;font-size:10px;line-height:1.5;box-shadow:0 8px 22px rgba(0,0,0,.3);transform:translate(-50%,12px);opacity:0;pointer-events:none;transition:.2s}.toast.show{opacity:1;transform:translate(-50%,0)}",
"@media(max-width:800px){.veil{padding:0}.studio{width:100%;height:100%;height:100dvh;border:0;border-radius:0}.content{grid-template-columns:1fr;padding:10px;gap:10px}.right{display:grid;grid-template-columns:1fr}.timeline{max-height:250px}.bar{padding:11px 12px}.status{font-size:8px}.stage-wrap{padding:8px}.cue{grid-template-columns:23px minmax(0,1fr) 63px 63px;gap:5px}}",
"@media(max-width:420px){.launcher{min-height:32px;padding:0 8px;font-size:9px}.status{display:none}.brand strong{font-size:11px}.cue{grid-template-columns:18px minmax(0,1fr) 58px 58px;padding:7px 3px}.cue-text{font-size:10px}.clock{width:68px;font-size:9px}.transport{gap:7px}.ratio{gap:4px}}",
"@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;transition-duration:.01ms!important;scroll-behavior:auto!important}}"
].join("\n");

const html = [
'<button class="launcher" id="launch" type="button" aria-label="Open Smart Lyrics"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16M4 12h11M4 17.5h7"/><path d="m18 11 1.3 2.7L22 15l-2.7 1.3L18 19l-1.3-2.7L14 15l2.7-1.3z"/></svg><span>Smart Lyrics</span></button>',
'<div class="veil" id="veil" hidden><section class="studio" role="dialog" aria-modal="true" aria-label="TIKDOWN Smart Lyrics Studio">',
'<header class="bar"><div class="brand"><span class="mark"><svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h12M4 18h8"/><path d="m17 10 1.3 2.5L21 14l-2.7 1.3L17 18l-1.3-2.7L13 14l2.7-1.5z"/></svg></span><div><strong>SMART LYRICS</strong><small>TIKDOWN / WHITE LYRIC STUDIO</small></div></div><div class="bar-actions"><span class="status" id="status" data-state="ready"><i class="dot"></i><span id="statusText">READY</span></span><button class="close" id="close" type="button" aria-label="Close">×</button></div></header>',
'<div class="content"><div class="left">',
'<section class="card"><div class="card-head"><span class="eyebrow">LIVE CANVAS / 01</span><span class="micro" id="previewLabel">WHITE · 16:9</span></div><div class="stage-wrap"><div class="stage" id="stage"><canvas id="canvas" width="1280" height="720"></canvas><span class="stage-corner">TIKDOWN / LYRICS</span><span class="stage-corner right">PREVIEW</span></div></div><div class="transport"><button class="play" id="play" type="button" disabled aria-label="Play">▶</button><span class="clock" id="clock">00:00 / 00:00</span><input class="seek" id="seek" type="range" min="0" max="1000" value="0" aria-label="Seek audio"><span class="ratio"><label for="ratio">RATIO</label><select class="field" id="ratio"><option value="landscape">16:9</option><option value="portrait">9:16</option></select></span></div></section>',
'<section class="card source"><div class="card-head" style="padding:0 0 11px;border:0"><span class="eyebrow">SOURCE AUDIO / 02</span><span class="micro" id="durationTag">NO FILE</span></div><label class="upload"><input id="file" type="file" accept="audio/*,video/mp4,video/webm,video/quicktime,.m4a,.wav,.mp3,.aac,.ogg"><span class="upload-icon">＋</span><span class="upload-copy"><strong>Choose an audio or video file</strong><small>MP3, WAV, M4A, AAC, OGG or MP4 · processed in this browser</small></span><span class="file-name" id="fileName">No file selected</span></label><div class="source-tools"><p class="hint">Video files supply the soundtrack; the lyric export uses a white canvas.</p></div><div id="mediaHost" hidden></div></section>',
'<section class="card"><div class="card-head"><span class="eyebrow">LYRIC SCRIPT / 03</span><span class="micro">ONE PHRASE PER LINE</span></div><div class="section-body"><textarea class="text-area" id="lyrics" placeholder="Paste your lyrics here…&#10;Write each phrase on a separate line.&#10;&#10;Each line becomes one animated lyric cue."></textarea><div class="actions"><button class="btn" id="auto" type="button" disabled>Auto timing</button><button class="btn subtle" id="ai" type="button" disabled>✦ AI detect lyrics</button><button class="btn" id="clear" type="button">Clear</button></div><p class="ai-note">AI runs on this device using Whisper. It may mishear sung vocals, harmonies or instrumental sections; always review the transcript and timing before export. First use downloads a model and may take time on mobile data.</p><div class="progress" id="aiProgress" hidden><span id="aiFill"></span></div></div></section>',
'</div><div class="right">',
'<section class="card"><div class="card-head"><span class="eyebrow">CUE TIMELINE / 04</span><span class="micro" id="cueCount">0 CUES</span></div><div class="timeline" id="timeline"><div class="empty">Add a song and paste your lyrics. Then generate timing or sync each phrase while listening.</div></div><div class="section-body" style="padding-top:8px"><div class="actions" style="margin-top:0"><button class="btn" id="sync" type="button" disabled>Sync selected to playhead</button><button class="btn" id="next" type="button" disabled>Sync next phrase →</button></div></div></section>',
'<section class="card export"><div class="card-head" style="padding:0 0 12px;border:0"><span class="eyebrow">RENDER / 05</span><span class="micro">720P · 30 FPS</span></div><div class="export-row"><div><strong>White cinematic lyric video</strong><small>Centered serif type · soft fade · progressive word reveal</small></div><span class="micro">H.264 / MP4*</span></div><div class="actions"><button class="btn primary" id="export" type="button" disabled>Render & download video</button></div><p class="hint" style="margin-top:9px">*MP4 is used when supported by this browser. Otherwise the studio exports WebM, a playable video format. Export is rendered locally and runs in real time.</p></section>',
'<section class="card"><div class="card-head"><span class="eyebrow">WORKFLOW NOTES</span><span class="micro">LOCAL PROCESSING</span></div><div class="section-body"><p class="hint">Your selected media and lyric text stay in the browser. No account or paid API is required. The AI model is downloaded from Hugging Face on first use and cached by your browser.</p><p class="hint" style="margin-top:8px">Tip: For tighter timing, play the song and use “Sync next phrase” whenever the next lyric begins. You can also edit every start/end time directly.</p></div></section>',
'</div></div><footer class="foot">TIKDOWN SMART LYRICS · YOUR MEDIA STAYS ON YOUR DEVICE · CHECK RIGHTS BEFORE SHARING</footer><div class="toast" id="toast" role="status" aria-live="polite"></div></section></div>'
].join("");

shadow.innerHTML = "<style>" + css + "</style>" + html;

const $ = (s) => shadow.querySelector(s);
const state = {
  file: null, media: null, objectUrl: null, duration: 0, lines: [], selected: 0,
  raf: 0, aiPipeline: null, exporting: false, toastTimer: 0, lastFocus: null,
  audioContext: null, mediaSource: null, sourceForMedia: null
};

const launch = $("#launch");
const veil = $("#veil");
const canvas = $("#canvas");
const ctx = canvas.getContext("2d", { alpha: false });
const lyricsInput = $("#lyrics");
const timeline = $("#timeline");

function status(message, stateName) {
  $("#statusText").textContent = message;
  $("#status").dataset.state = stateName || "ready";
}
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.remove("show"), 4200);
}
function timeLabel(value) {
  const n = Math.max(0, Number(value) || 0);
  const m = Math.floor(n / 60).toString().padStart(2, "0");
  const s = Math.floor(n % 60).toString().padStart(2, "0");
  return m + ":" + s;
}
function currentTime() { return state.media ? state.media.currentTime || 0 : 0; }
function setClock() {
  $("#clock").textContent = timeLabel(currentTime()) + " / " + timeLabel(state.duration);
  $("#seek").value = state.duration > 0 ? Math.round(currentTime() / state.duration * 1000) : 0;
}
function currentMime(file) {
  return file.type || (/\.(mp4|mov|webm)$/i.test(file.name) ? "video/mp4" : "audio/mpeg");
}
function enableActions() {
  const hasMedia = Boolean(state.media && state.duration > 0);
  const hasLines = state.lines.length > 0;
  $("#play").disabled = !hasMedia || state.exporting;
  $("#seek").disabled = state.exporting || !hasMedia;
  $("#auto").disabled = !hasMedia || !hasLines;
  $("#ai").disabled = !state.file;
  $("#sync").disabled = !hasMedia || !hasLines;
  $("#next").disabled = !hasMedia || !hasLines;
  $("#export").disabled = !hasMedia || !hasLines || state.exporting;
}
function renderTimeline() {
  timeline.replaceChildren();
  $("#cueCount").textContent = state.lines.length + (state.lines.length === 1 ? " CUE" : " CUES");
  if (!state.lines.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Add a song and paste your lyrics. Then generate timing or sync each phrase while listening.";
    timeline.append(empty);
    enableActions();
    return;
  }
  state.lines.forEach((line, index) => {
    const row = document.createElement("div");
    row.className = "cue" + (index === state.selected ? " selected" : "");
    row.addEventListener("click", (event) => {
      if (event.target instanceof HTMLInputElement) return;
      state.selected = index;
      if (state.media) state.media.currentTime = Math.max(0, line.start);
      renderTimeline();
      draw();
    });
    const number = document.createElement("span");
    number.className = "cue-index";
    number.textContent = String(index + 1).padStart(2, "0");
    const phrase = document.createElement("span");
    phrase.className = "cue-text";
    phrase.textContent = line.text;
    const startWrap = document.createElement("label");
    startWrap.innerHTML = "<small>IN · SEC</small>";
    const start = document.createElement("input");
    start.type = "number"; start.min = "0"; start.max = String(state.duration || 9999); start.step = "0.05";
    start.value = Number(line.start).toFixed(2);
    start.setAttribute("aria-label", "Cue start seconds");
    start.addEventListener("change", () => {
      line.start = Math.max(0, Math.min(state.duration || 99999, Number(start.value) || 0));
      if (line.end <= line.start) line.end = Math.min(state.duration || line.start + 2, line.start + 1);
      renderTimeline(); draw();
    });
    startWrap.append(start);
    const endWrap = document.createElement("label");
    endWrap.innerHTML = "<small>OUT · SEC</small>";
    const end = document.createElement("input");
    end.type = "number"; end.min = "0"; end.max = String(state.duration || 9999); end.step = "0.05";
    end.value = Number(line.end).toFixed(2);
    end.setAttribute("aria-label", "Cue end seconds");
    end.addEventListener("change", () => {
      line.end = Math.max(line.start + 0.1, Math.min(state.duration || 99999, Number(end.value) || line.start + 1));
      renderTimeline(); draw();
    });
    endWrap.append(end);
    row.append(number, phrase, startWrap, endWrap);
    timeline.append(row);
  });
  enableActions();
}
function parseLyrics() {
  const phrases = lyricsInput.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  state.lines = phrases.map(text => ({ text, start: 0, end: 0 }));
  state.selected = 0;
  if (state.duration) autoTiming(false);
  else renderTimeline();
}
function autoTiming(showMessage) {
  if (!state.lines.length || !state.duration) return;
  const count = state.lines.length;
  const gap = Math.min(0.11, state.duration / (count * 10));
  const totalGap = gap * Math.max(0, count - 1);
  const available = Math.max(0.5, state.duration - totalGap);
  const weights = state.lines.map(item => Math.max(1, item.text.split(/\s+/).length) + Math.min(3, item.text.length / 32));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let cursor = 0;
  state.lines.forEach((line, index) => {
    const span = available * weights[index] / totalWeight;
    line.start = cursor;
    line.end = index === count - 1 ? state.duration : Math.min(state.duration, cursor + span);
    cursor = line.end + gap;
  });
  state.selected = 0;
  renderTimeline();
  draw();
  if (showMessage !== false) toast("Timing generated from phrase length. Play and fine-tune each cue.");
}
function resizeCanvas() {
  const portrait = $("#ratio").value === "portrait";
  canvas.width = portrait ? 720 : 1280;
  canvas.height = portrait ? 1280 : 720;
  $("#stage").style.aspectRatio = portrait ? "9 / 16" : "16 / 9";
  $("#previewLabel").textContent = "WHITE · " + (portrait ? "9:16" : "16:9");
  draw();
}
function wrapPhrase(text, maxWidth, font) {
  ctx.font = font;
  const words = String(text || "").split(/\s+/);
  const lines = [];
  let current = "";
  words.forEach(word => {
    const candidate = current ? current + " " + word : word;
    if (current && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current); current = word;
    } else current = candidate;
  });
  if (current) lines.push(current);
  return lines;
}
function drawPhrase(text, y, alpha, scale, revealCount) {
  if (!text) return;
  const width = canvas.width * 0.8;
  const fontSize = Math.round(Math.min(canvas.width * 0.067, canvas.height * 0.105) * scale);
  const font = "600 " + fontSize + "px Georgia, 'Times New Roman', serif";
  const words = String(text).split(/\s+/);
  const shown = typeof revealCount === "number" ? Math.max(0, Math.min(words.length, revealCount)) : words.length;
  const visibleText = words.slice(0, shown).join(" ");
  if (!visibleText) return;
  const wrapped = wrapPhrase(visibleText, width, font);
  const lineHeight = fontSize * 1.18;
  const startY = y - ((wrapped.length - 1) * lineHeight) / 2;
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(23,23,23," + alpha + ")";
  ctx.shadowColor = "rgba(20,20,20," + (alpha * 0.13) + ")";
  ctx.shadowBlur = fontSize * 0.22;
  wrapped.forEach((part, index) => ctx.fillText(part, canvas.width / 2, startY + index * lineHeight, width));
  ctx.shadowBlur = 0;
}
function draw(atTime) {
  if (!ctx) return;
  const t = Number.isFinite(atTime) ? atTime : currentTime();
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  if (!state.lines.length) {
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = "#191919"; ctx.font = "600 " + Math.round(W * .055) + "px Georgia,serif";
    ctx.fillText("Your words, in motion.", W / 2, H / 2 - 12);
    ctx.fillStyle = "#a2a2a2"; ctx.font = "500 " + Math.round(W * .012) + "px Arial,sans-serif";
    ctx.fillText("ADD A SONG AND LYRICS TO BEGIN", W / 2, H / 2 + 42);
    return;
  }
  let index = state.lines.findIndex(line => t >= line.start && t < line.end);
  if (index < 0) {
    index = state.lines.reduce((last, line, i) => line.start <= t ? i : last, -1);
  }
  if (index < 0) return;
  const active = state.lines[index];
  const span = Math.max(.1, active.end - active.start);
  const progress = Math.max(0, Math.min(1, (t - active.start) / span));
  const words = active.text.split(/\s+/);
  const reveal = Math.max(1, Math.min(words.length, Math.ceil(progress * words.length)));
  const fadeIn = Math.min(1, Math.max(0, (t - active.start) / .22));
  const scale = 1.035 - .035 * Math.min(1, progress);
  if (index > 0) drawPhrase(state.lines[index - 1].text, H * .32, .18, .88);
  drawPhrase(active.text, H * .52, fadeIn, scale, reveal);
  if (index + 1 < state.lines.length) {
    const next = state.lines[index + 1];
    if (next.start - t < .75 && next.start > t) {
      const a = .11 * (1 - (next.start - t) / .75);
      drawPhrase(next.text, H * .72, a, .9);
    }
  }
}
function tick() {
  if (state.media && !state.media.paused && !state.media.ended) {
    draw(); setClock(); state.raf = requestAnimationFrame(tick);
  } else {
    cancelAnimationFrame(state.raf); setClock(); draw();
  }
}
function togglePlayback() {
  if (!state.media) return;
  if (state.media.paused) {
    state.media.play().then(() => {
      $("#play").textContent = "Ⅱ";
      tick();
    }).catch(() => toast("This file could not be played by the browser."));
  } else {
    state.media.pause();
    $("#play").textContent = "▶";
    tick();
  }
}
function syncSelected(moveNext) {
  if (!state.media || !state.lines.length) return;
  if (moveNext) state.selected = Math.min(state.lines.length - 1, state.selected + 1);
  const now = Math.max(0, currentTime());
  const line = state.lines[state.selected];
  line.start = now;
  if (state.selected > 0) state.lines[state.selected - 1].end = now;
  if (line.end <= now) line.end = Math.min(state.duration, now + Math.max(1.2, state.duration / Math.max(1, state.lines.length) * 1.2));
  if (state.selected + 1 < state.lines.length && line.end > state.lines[state.selected + 1].start) {
    line.end = Math.max(now + .25, state.lines[state.selected + 1].start);
  }
  renderTimeline(); draw();
  toast("Cue " + (state.selected + 1) + " synced at " + now.toFixed(2) + " seconds.");
}

async function loadFile(file) {
  if (!file) return;
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
  if (state.media) {
    state.media.pause();
    state.media.removeAttribute("src");
    state.media.load();
  }
  state.file = file;
  state.objectUrl = URL.createObjectURL(file);
  const isVideo = file.type.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(file.name);
  const media = document.createElement(isVideo ? "video" : "audio");
  media.preload = "metadata";
  media.playsInline = true;
  media.controls = false;
  media.src = state.objectUrl;
  media.style.display = "none";
  $("#mediaHost").replaceChildren(media);
  state.media = media;
  $("#fileName").textContent = file.name;
  $("#fileName").title = file.name;
  status("LOADING MEDIA", "working");
  media.onloadedmetadata = () => {
    state.duration = Number.isFinite(media.duration) ? media.duration : 0;
    $("#durationTag").textContent = timeLabel(state.duration);
    if (state.lines.length) autoTiming(false);
    else { renderTimeline(); draw(); }
    enableActions(); setClock();
    status("MEDIA READY", "ready");
    toast("Media loaded. Paste your lyrics to create the cue timeline.");
  };
  media.onerror = () => {
    status("MEDIA ERROR", "error");
    toast("This audio or video format could not be decoded by the browser. Try MP3, WAV or MP4.");
  };
  media.load();
}
function decodeAudioFile() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) throw new Error("Web Audio is not available in this browser.");
  return state.file.arrayBuffer().then(async bytes => {
    const audioCtx = new Ctx();
    try { return await audioCtx.decodeAudioData(bytes.slice(0)); }
    finally { await audioCtx.close().catch(() => {}); }
  });
}
async function resampleMono(buffer, targetRate) {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Offline) throw new Error("Offline audio processing is not supported.");
  const length = Math.ceil(buffer.duration * targetRate);
  const offline = new Offline(1, length, targetRate);
  const mono = offline.createBuffer(1, buffer.length, buffer.sampleRate);
  const out = mono.getChannelData(0);
  const left = buffer.getChannelData(0);
  if (buffer.numberOfChannels > 1) {
    const right = buffer.getChannelData(1);
    for (let i = 0; i < out.length; i++) out[i] = (left[i] + right[i]) * .5;
  } else out.set(left);
  const source = offline.createBufferSource();
  source.buffer = mono; source.connect(offline.destination); source.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0);
}
function aiProgress(event) {
  if (!event || !event.status) return;
  const percent = Number(event.progress);
  if (Number.isFinite(percent)) $("#aiFill").style.width = Math.max(0, Math.min(100, percent)) + "%";
  if (event.status === "progress") status("DOWNLOADING AI MODEL", "working");
  else if (event.status === "done") status("MODEL READY", "ready");
}
async function detectLyrics() {
  if (!state.file) return;
  const button = $("#ai");
  button.disabled = true;
  $("#aiProgress").hidden = false;
  $("#aiFill").style.width = "0%";
  status("PREPARING AUDIO", "working");
  try {
    toast("Preparing audio. First AI use may download a model of tens of megabytes.");
    const buffer = await decodeAudioFile();
    if (buffer.duration > 600) throw new Error("For mobile stability, AI lyric detection is limited to files up to 10 minutes.");
    const audio = await resampleMono(buffer, 16000);
    if (!state.aiPipeline) {
      status("LOADING WHISPER MODEL", "working");
      const mod = await import(/* @vite-ignore */ "https://esm.sh/@huggingface/transformers@3.7.2");
      mod.env.allowLocalModels = false;
      mod.env.allowRemoteModels = true;
      mod.env.useBrowserCache = true;
      if (mod.env.backends && mod.env.backends.onnx && mod.env.backends.onnx.wasm) {
        mod.env.backends.onnx.wasm.numThreads = 1;
      }
      state.aiPipeline = await mod.pipeline("automatic-speech-recognition", "onnx-community/whisper-tiny", {
        device: "wasm",
        dtype: "q8",
        progress_callback: aiProgress
      });
    }
    status("LISTENING TO VOCALS", "working");
    const result = await state.aiPipeline(audio, {
      sampling_rate: 16000,
      return_timestamps: "word",
      chunk_length_s: 20,
      stride_length_s: 4
    });
    const chunks = Array.isArray(result.chunks) ? result.chunks : [];
    if (chunks.length) {
      const words = chunks.filter(item => item && item.text && Array.isArray(item.timestamp) && Number.isFinite(item.timestamp[0]))
        .map(item => ({ text: item.text.trim(), start: Math.max(0, item.timestamp[0]), end: Number.isFinite(item.timestamp[1]) ? item.timestamp[1] : item.timestamp[0] + .25 }))
        .filter(item => item.text);
      const phrases = [];
      let group = [];
      words.forEach((word, index) => {
        group.push(word);
        const punctuated = /[.!?,;:]$/.test(word.text);
        if (group.length >= 5 || punctuated || index === words.length - 1) {
          phrases.push({ text: group.map(w => w.text).join(" ").replace(/\s+([,.!?;:])/g, "$1"), start: group[0].start, end: Math.max(group[0].start + .25, group[group.length - 1].end) });
          group = [];
        }
      });
      if (phrases.length) {
        state.lines = phrases;
        state.selected = 0;
        lyricsInput.value = phrases.map(x => x.text).join("\n");
      }
    } else if (result.text) {
      lyricsInput.value = result.text.trim();
      parseLyrics();
    }
    if (!state.lines.length) throw new Error("The model did not return usable words or timestamps.");
    renderTimeline(); draw(); enableActions();
    status("LYRICS DETECTED", "ready");
    toast("AI produced a first draft. Check every word and cue; songs can be misheard.");
  } catch (error) {
    console.error("[TIKDOWN Smart Lyrics] AI detection failed", error);
    status("AI DETECTION FAILED", "error");
    toast(error && error.message ? error.message : "AI lyric detection failed. You can paste lyrics manually.");
  } finally {
    button.disabled = false;
    $("#aiProgress").hidden = true;
    enableActions();
  }
}

function chooseRecorderType() {
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
  const types = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm"
  ];
  return types.find(type => MediaRecorder.isTypeSupported(type)) || "";
}
async function attachAudioOutput() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) throw new Error("Web Audio is not supported.");
  if (!state.audioContext || state.sourceForMedia !== state.media) {
    if (state.audioContext) {
      try { state.mediaSource && state.mediaSource.disconnect(); } catch {}
      await state.audioContext.close().catch(() => {});
    }
    state.audioContext = new AudioCtx();
    state.mediaSource = state.audioContext.createMediaElementSource(state.media);
    state.mediaSource.connect(state.audioContext.destination);
    state.sourceForMedia = state.media;
  }
  await state.audioContext.resume();
  const destination = state.audioContext.createMediaStreamDestination();
  state.mediaSource.connect(destination);
  return destination;
}
async function exportVideo() {
  if (!state.media || !state.lines.length || state.exporting) return;
  if (!window.MediaRecorder || !canvas.captureStream) {
    toast("Video recording is not supported in this browser. Try a current Chrome browser.");
    return;
  }
  const type = chooseRecorderType();
  if (!type) { toast("This browser does not expose a supported MP4 or WebM recorder."); return; }
  if (state.duration > 600) { toast("For stability on mobile, exports are limited to 10 minutes."); return; }
  state.exporting = true;
  enableActions();
  const button = $("#export");
  button.textContent = "Preparing renderer…";
  status("RENDERING VIDEO", "working");
  let audioContext = null;
  let destination = null;
  let recorder = null;
  let stream = null;
  let animation = 0;
  let chunks = [];
  let finished = false;
  try {
    destination = await attachAudioOutput();
    audioContext = state.audioContext;
    $("#aiProgress").hidden = false;
    $("#aiFill").style.width = "0%";
    stream = canvas.captureStream(30);
    destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
    const mime = type;
    recorder = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: $("#ratio").value === "portrait" ? 5200000 : 4500000,
      audioBitsPerSecond: 128000
    });
    chunks = [];
    recorder.ondataavailable = event => { if (event.data && event.data.size) chunks.push(event.data); };
    const stopPromise = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = event => reject(event.error || new Error("The browser recorder failed."));
    });
    const previousTime = state.media.currentTime;
    state.media.pause();
    state.media.currentTime = 0;
    await new Promise(resolve => {
      if (state.media.readyState >= 2) resolve();
      else state.media.addEventListener("seeked", resolve, { once: true });
    });
    draw(0);
    recorder.start(1000);
    const renderLoop = () => {
      if (finished) return;
      draw(currentTime());
      const percent = state.duration > 0 ? currentTime() / state.duration * 100 : 0;
      $("#aiFill").style.width = percent + "%";
      $("#export").textContent = "Rendering " + Math.round(percent) + "%…";
      if (!state.media.ended && !state.media.paused) animation = requestAnimationFrame(renderLoop);
    };
    const ended = new Promise(resolve => {
      state.media.addEventListener("ended", resolve, { once: true });
    });
    await state.media.play();
    renderLoop();
    await ended;
    draw(state.duration);
    await new Promise(resolve => setTimeout(resolve, 180));
    finished = true;
    cancelAnimationFrame(animation);
    if (recorder.state !== "inactive") recorder.stop();
    await stopPromise;
    state.media.pause();
    state.media.currentTime = Math.min(previousTime, state.duration);
    draw(); setClock();
    const outputType = recorder.mimeType || (mime.includes("mp4") ? "video/mp4" : "video/webm");
    const blob = new Blob(chunks, { type: outputType });
    if (!blob.size) throw new Error("The renderer returned an empty video file.");
    const ext = outputType.includes("mp4") ? "mp4" : "webm";
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "TIKDOWN_Smart_Lyrics." + ext;
    shadow.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status("EXPORT READY", "ready");
    toast("Video saved as " + ext.toUpperCase() + " · " + (blob.size / 1048576).toFixed(1) + " MB.");
  } catch (error) {
    console.error("[TIKDOWN Smart Lyrics] export failed", error);
    status("EXPORT FAILED", "error");
    toast(error && error.message ? error.message : "Video export failed. Try again with a shorter track.");
    if (recorder && recorder.state !== "inactive") { try { recorder.stop(); } catch {} }
  } finally {
    finished = true;
    cancelAnimationFrame(animation);
    if (stream) stream.getTracks().forEach(track => track.stop());
    if (destination && state.mediaSource) { try { state.mediaSource.disconnect(destination); } catch {} }
    state.exporting = false;
    $("#export").textContent = "Render & download video";
    $("#aiProgress").hidden = true;
    enableActions();
  }
}

function openStudio() {
  state.lastFocus = document.activeElement;
  veil.hidden = false;
  requestAnimationFrame(() => veil.classList.add("open"));
  document.documentElement.style.overflow = "hidden";
  $("#close").focus();
}
function closeStudio() {
  if (state.exporting) { toast("Let the current render finish before closing the studio."); return; }
  veil.classList.remove("open");
  setTimeout(() => { veil.hidden = true; }, 240);
  document.documentElement.style.overflow = "";
  if (state.media) { state.media.pause(); $("#play").textContent = "▶"; }
  if (state.lastFocus && typeof state.lastFocus.focus === "function") state.lastFocus.focus();
  draw();
}

launch.addEventListener("click", openStudio);
$("#close").addEventListener("click", closeStudio);
veil.addEventListener("click", event => { if (event.target === veil) closeStudio(); });
document.addEventListener("keydown", event => { if (event.key === "Escape" && !veil.hidden) closeStudio(); });
$("#file").addEventListener("change", event => loadFile(event.target.files && event.target.files[0]));
$("#play").addEventListener("click", togglePlayback);
$("#seek").addEventListener("input", event => {
  if (!state.media || !state.duration) return;
  state.media.currentTime = Number(event.target.value) / 1000 * state.duration;
  draw(); setClock();
});
$("#ratio").addEventListener("change", resizeCanvas);
lyricsInput.addEventListener("input", parseLyrics);
$("#auto").addEventListener("click", () => autoTiming(true));
$("#ai").addEventListener("click", detectLyrics);
$("#clear").addEventListener("click", () => {
  lyricsInput.value = ""; state.lines = []; state.selected = 0; renderTimeline(); draw();
});
$("#sync").addEventListener("click", () => syncSelected(false));
$("#next").addEventListener("click", () => syncSelected(true));
$("#export").addEventListener("click", exportVideo);
state.duration = 0;
resizeCanvas();
draw();
