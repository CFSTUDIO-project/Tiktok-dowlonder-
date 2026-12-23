/* Pure FFmpeg argument builders. Input and output names are added by the runner. */
// "ultrafast" turns off the tools that make H.264 small: a compressed copy came out twice the
// size of its source. Compression uses "veryfast"; the other jobs favour speed with "superfast".
const h264 = (preset) => ["-c:v", "libx264", "-preset", preset, "-pix_fmt", "yuv420p"];

const seek = (start) => ["-ss", Number(start).toFixed(2)];

/** Removing audio copies the video stream, so picture quality is untouched. */
export function muteArgs(input, output) {
  return ["-i", input, "-map", "0:v:0", "-c:v", "copy", "-an", "-movflags", "+faststart", output];
}

export function compressArgs(input, output, { quality, mute }) {
  const crf = Math.round(18 + (10 - quality) * 2.4);
  const audio = mute ? ["-an"] : ["-c:a", "aac", "-b:a", Math.round(32 + quality * 12) + "k"];
  return ["-i", input, "-map", "0:v:0", "-map", "0:a?", ...h264("veryfast"), "-crf", String(crf), ...audio, "-movflags", "+faststart", output];
}

export function compatArgs(input, output, { mute }) {
  const audio = mute ? ["-an"] : ["-c:a", "copy"];
  return ["-i", input, "-map", "0:v:0", "-map", "0:a?", ...h264("superfast"), "-crf", "20", ...audio, "-movflags", "+faststart", output];
}

export function trimArgs(input, output, { start, duration, precise }) {
  const codec = precise ? [...h264("superfast"), "-crf", "20", "-c:a", "aac", "-b:a", "160k"] : ["-c", "copy", "-avoid_negative_ts", "make_zero"];
  return [...seek(start), "-i", input, "-t", Number(duration).toFixed(2), ...codec, "-movflags", "+faststart", output];
}

export function gifArgs(input, output, { start, duration }) {
  const filter = "fps=12,scale='min(360,iw)':-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4";
  return [...seek(start), "-t", Number(duration).toFixed(2), "-i", input, "-vf", filter, "-loop", "0", output];
}

export function ringtoneArgs(input, output, { start, duration }) {
  const fade = "afade=t=in:st=0:d=0.4,afade=t=out:st=" + Math.max(0, duration - 1).toFixed(2) + ":d=1";
  return [...seek(start), "-t", Number(duration).toFixed(2), "-i", input, "-vn", "-af", fade, "-c:a", "libmp3lame", "-b:a", "192k", output];
}

export function mp3Args(input, output, { bitrate }) {
  return ["-i", input, "-vn", "-c:a", "libmp3lame", "-b:a", bitrate + "k", output];
}
