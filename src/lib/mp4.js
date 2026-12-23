/*
 * Reads an MP4 header to report the real resolution and codec of a file.
 * It never decodes video, so it works even when the browser cannot play H.265.
 */
const CODECS = {
  avc1: "H.264", avc3: "H.264",
  hvc1: "H.265", hev1: "H.265", bvc1: "H.265",
  bvc2: "H.266", vvc1: "H.266", vvi1: "H.266",
  av01: "AV1", vp09: "VP9", mp4v: "MPEG-4"
};
const CHUNK = 256 * 1024;

function readType(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset), view.getUint8(offset + 1),
    view.getUint8(offset + 2), view.getUint8(offset + 3)
  );
}

function readBoxHeader(view, offset) {
  if (offset < 0 || offset + 8 > view.byteLength) return null;
  let size = view.getUint32(offset);
  const type = readType(view, offset + 4);
  let header = 8;
  if (size === 1) {
    if (offset + 16 > view.byteLength) return null;
    size = view.getUint32(offset + 8) * 2 ** 32 + view.getUint32(offset + 12);
    header = 16;
  }
  return { type, size, header };
}

function* children(view, start, end) {
  let offset = start;
  while (offset + 8 <= end) {
    const box = readBoxHeader(view, offset);
    if (!box) return;
    const size = box.size === 0 ? end - offset : box.size;
    if (size < box.header) return;
    yield { type: box.type, start: offset + box.header, end: Math.min(end, offset + size) };
    offset += size;
  }
}

function find(view, parent, type) {
  for (const child of children(view, parent.start, parent.end)) {
    if (child.type === type) return child;
  }
  return null;
}

function parseMoov(view, moov) {
  for (const trak of children(view, moov.start, moov.end)) {
    if (trak.type !== "trak") continue;
    const mdia = find(view, trak, "mdia");
    const hdlr = mdia && find(view, mdia, "hdlr");
    if (!hdlr || hdlr.start + 12 > hdlr.end || readType(view, hdlr.start + 8) !== "vide") continue;
    const minf = find(view, mdia, "minf");
    const stbl = minf && find(view, minf, "stbl");
    const stsd = stbl && find(view, stbl, "stsd");
    if (!stsd || stsd.start + 44 > stsd.end) continue;
    const entry = stsd.start + 8;
    const fourcc = readType(view, entry + 4);
    return {
      codec: CODECS[fourcc] || fourcc,
      width: view.getUint16(entry + 32),
      height: view.getUint16(entry + 34)
    };
  }
  return null;
}

/**
 * fetchRange(start, end) must resolve to { bytes: ArrayBuffer, total: number|null }.
 * Resolves to { codec, width, height, bytes } or null when there is no video track.
 */
export async function inspectVideo(fetchRange) {
  const first = await fetchRange(0, CHUNK - 1);
  let view = new DataView(first.bytes);
  let base = 0;
  const total = first.total ?? first.bytes.byteLength;
  let offset = 0;

  for (let hop = 0; hop < 12 && offset < total; hop += 1) {
    let box = readBoxHeader(view, offset - base);
    if (!box) {
      const next = await fetchRange(offset, Math.min(total, offset + CHUNK) - 1);
      view = new DataView(next.bytes);
      base = offset;
      box = readBoxHeader(view, 0);
      if (!box) return null;
    }
    const size = box.size || total - offset;
    if (size < box.header) return null;
    if (box.type === "moov") {
      if (offset - base + size > view.byteLength) {
        if (size > 8 * 1024 * 1024) return null;
        const whole = await fetchRange(offset, offset + size - 1);
        view = new DataView(whole.bytes);
        base = offset;
      }
      const info = parseMoov(view, {
        start: offset - base + box.header,
        end: Math.min(view.byteLength, offset - base + size)
      });
      return info && { ...info, bytes: total };
    }
    offset += size;
  }
  return null;
}

export function inspectBlob(blob) {
  return inspectVideo(async (start, end) => ({
    bytes: await blob.slice(start, end + 1).arrayBuffer(),
    total: blob.size
  }));
}
