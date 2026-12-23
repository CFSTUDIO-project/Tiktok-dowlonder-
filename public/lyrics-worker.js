/*
 * Runs Whisper inside the browser, off the main thread, and returns words with timestamps.
 * Models ending in _timestamped are exported with the attention outputs that word timing needs.
 * Messages in:  { type: "load", model } and { type: "run", id, audio, language }
 * Messages out: { type: "download", info }, { type: "ready" }, { type: "result", id, words }, { type: "error", id, message }
 */
import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2";

env.allowLocalModels = false;
env.useBrowserCache = true;

const MODELS = {
  tiny: "onnx-community/whisper-tiny_timestamped",
  base: "onnx-community/whisper-base_timestamped",
  small: "onnx-community/whisper-small_timestamped"
};

let recognizer = null;
let loadedModel = "";

const send = (message) => self.postMessage(message);

async function create(model, dtype) {
  return pipeline("automatic-speech-recognition", MODELS[model], {
    device: "wasm",
    dtype,
    progress_callback: (info) => send({ type: "download", info })
  });
}

async function load(model) {
  if (!MODELS[model]) throw new Error("Model tidak dikenal.");
  if (recognizer && loadedModel === model) return;
  recognizer = null;
  loadedModel = "";
  try {
    recognizer = await create(model, "q8");
  } catch (firstError) {
    // The small model is too large to risk a second, bigger download on a phone.
    if (model === "small") throw firstError;
    recognizer = await create(model, "fp32");
  }
  loadedModel = model;
}

async function run(audio, language) {
  const output = await recognizer(audio, {
    return_timestamps: "word",
    task: "transcribe",
    ...(language ? { language } : {})
  });
  const chunks = (Array.isArray(output) ? output.flatMap((item) => item.chunks || []) : output.chunks) || [];
  return chunks
    .map((chunk) => ({ text: String(chunk.text ?? ""), start: chunk.timestamp?.[0], end: chunk.timestamp?.[1] }))
    .filter((word) => word.text.trim() && Number.isFinite(word.start));
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") {
      await load(data.model);
      send({ type: "ready" });
    } else if (data.type === "run") {
      if (!recognizer) throw new Error("Model belum dimuat.");
      const words = await run(data.audio, data.language);
      send({ type: "result", id: data.id, words });
    }
  } catch (error) {
    const message = String(error?.message || error);
    send({
      type: "error",
      id: data?.id,
      message: /cross attention|output_attentions/i.test(message)
        ? "Model ini tidak punya data waktu per kata. Pilih model lain atau pakai mode Cloud."
        : message.slice(0, 240)
    });
  }
};
