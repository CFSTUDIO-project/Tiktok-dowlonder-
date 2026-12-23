import test from "node:test";
import assert from "node:assert/strict";
import { guessLanguage, languageCode, LANGUAGES } from "../src/studio/language.js";
import { fixOverlaps, spreadWords } from "../src/studio/lyrics.js";

test("guessLanguage reads the script first", () => {
  assert.equal(guessLanguage("안녕하세요 오늘은 정말 좋은 날이에요 사랑해요"), "ko");
  assert.equal(guessLanguage("今日はいい天気ですね。私はあなたが好きです"), "ja");
  assert.equal(guessLanguage("我喜欢你，今天天气很好，我们一起去吧"), "zh");
  assert.equal(guessLanguage("Привет, как дела? Я люблю тебя"), "ru");
  assert.equal(guessLanguage("ฉันรักเธอมากเลยนะ วันนี้อากาศดี"), "th");
  assert.equal(guessLanguage("أنا أحبك كثيرا وأريدك أن تبقى معي"), "ar");
  assert.equal(guessLanguage("मैं तुमसे बहुत प्यार करता हूँ आज"), "hi");
});

test("guessLanguage tells Latin-script languages apart by common words", () => {
  assert.equal(guessLanguage("We were walking through the city lights and you know I can't let go of this"), "en");
  assert.equal(guessLanguage("Aku tidak bisa hidup tanpa kamu, yang aku mau hanya kamu dan cinta ini"), "id");
  assert.equal(guessLanguage("No sé qué hacer con este amor, te quiero y no te puedo olvidar por ti"), "es");
  assert.equal(guessLanguage("Je ne sais pas pourquoi je t'aime, mais je suis dans le noir avec toi et nous"), "fr");
  assert.equal(guessLanguage("Ich weiß nicht warum du mich nicht liebst, ich bin ein Mensch und wir sind zu zweit"), "de");
});

test("guessLanguage stays quiet when it cannot tell", () => {
  assert.equal(guessLanguage(""), "");
  assert.equal(guessLanguage("la la la"), "");
  assert.equal(guessLanguage("Rakata zumba felo dinga wetu"), "");
  assert.equal(guessLanguage("12345 !!!"), "");
});

test("languageCode accepts codes and English names", () => {
  assert.equal(languageCode("english"), "en");
  assert.equal(languageCode("Japanese"), "ja");
  assert.equal(languageCode("ID"), "id");
  assert.equal(languageCode(""), "");
  assert.equal(languageCode("not a language at all"), "");
  assert.ok(LANGUAGES.every(([code, name]) => /^[a-z]{2}$/.test(code) && name));
});

test("fixOverlaps sorts, separates equal starts and trims the line before", () => {
  const make = (start, end, text) => ({ start, end, text, words: spreadWords(text, start, end) });
  const fixed = fixOverlaps([make(5, 9, "third line here"), make(0, 4, "first line"), make(5.05, 8, "equal start line"), make(1, 3, "too early")]);
  assert.equal(fixed.length, 4);
  for (let index = 1; index < fixed.length; index += 1) {
    assert.ok(fixed[index].start >= fixed[index - 1].start + 0.25 - 1e-9, "starts are apart at " + index);
    assert.ok(fixed[index - 1].end <= fixed[index].start - 0.02 + 1e-9, "no overlap at " + index);
  }
  assert.ok(fixed.every((line) => line.end > line.start));
  assert.ok(fixed.every((line) => line.words.every((word) => word.start >= line.start - 1e-9 && word.end <= line.end + 1e-9)));
});
