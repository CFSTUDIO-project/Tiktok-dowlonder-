/* Languages for the listener, and a guess from lyric text so the right one is pre-selected. */

export const LANGUAGES = [
  ["id", "Indonesia"], ["en", "Inggris"], ["ms", "Melayu"], ["ja", "Jepang"], ["ko", "Korea"],
  ["zh", "Mandarin"], ["es", "Spanyol"], ["pt", "Portugis"], ["fr", "Prancis"], ["de", "Jerman"],
  ["it", "Italia"], ["ru", "Rusia"], ["tr", "Turki"], ["ar", "Arab"], ["hi", "Hindi"],
  ["th", "Thai"], ["vi", "Vietnam"]
];

const NAMES = {
  indonesian: "id", english: "en", malay: "ms", japanese: "ja", korean: "ko", chinese: "zh", mandarin: "zh",
  cantonese: "zh", spanish: "es", portuguese: "pt", french: "fr", german: "de", italian: "it", russian: "ru",
  turkish: "tr", arabic: "ar", hindi: "hi", thai: "th", vietnamese: "vi", lao: "lo", khmer: "km", burmese: "my"
};

/** "english" → "en", "EN" → "en", unknown → "". */
export function languageCode(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return "";
  if (NAMES[text]) return NAMES[text];
  return /^[a-z]{2,3}$/.test(text) ? text : "";
}

const SCRIPTS = [
  ["ko", /[\uAC00-\uD7AF\u1100-\u11FF]/gu],
  ["ja", /[\u3040-\u30FF]/gu],
  ["th", /[\u0E00-\u0E7F]/gu],
  ["ar", /[\u0600-\u06FF]/gu],
  ["hi", /[\u0900-\u097F]/gu],
  ["ru", /[\u0400-\u04FF]/gu]
];
const HAN = /[\u4E00-\u9FFF]/gu;

const WORDS = {
  en: "the you and i to me my it in is of that on we be for your with this but not are so just can know like all",
  id: "yang aku kamu dan di tidak ini itu dengan untuk dari ada kau ku mu bukan saja akan pada ke kita tak ya sudah lagi apa mau hati cinta",
  es: "el la que de no te me y en un una es lo se por con para mi tu amor yo como pero más",
  pt: "você não eu que de e um uma é em com para meu minha mais mas amor te se do da",
  fr: "je tu le la les de et un une est pas que pour mon ma avec dans ce il elle nous vous",
  de: "ich du und der die das nicht ist ein eine mit mir mich dich wir zu auf es",
  it: "il lo la che di e un una non per con mi ti sei sono io tu amore ma più",
  tr: "ve bir bu ben sen ne için de da çok değil ama sana beni",
  vi: "và của là không anh em tôi một những có được trong cho"
};
const SETS = Object.entries(WORDS).map(([code, list]) => [code, new Set(list.split(" "))]);

/** Best guess of the language of some lyrics, or "" when it cannot be told. */
export function guessLanguage(text) {
  const sample = String(text || "").slice(0, 6000);
  const letters = (sample.match(/\p{L}/gu) || []).length;
  if (letters < 6) return "";

  const kana = (sample.match(SCRIPTS[1][1]) || []).length;
  const han = (sample.match(HAN) || []).length;
  for (const [code, pattern] of SCRIPTS) {
    const count = (sample.match(pattern) || []).length;
    if (count / letters >= 0.2) return code;
  }
  if (han / letters >= 0.2) return kana > 0 ? "ja" : "zh";

  const tokens = sample.toLowerCase().match(/[\p{L}']+/gu) || [];
  if (tokens.length < 4) return "";
  const scores = SETS.map(([code, set]) => [code, tokens.reduce((sum, token) => sum + (set.has(token) ? 1 : 0), 0)]).sort((a, b) => b[1] - a[1]);
  const [top, second] = scores;
  if (top[1] < 3 || top[1] < second[1] * 1.4) return "";
  return top[0];
}
