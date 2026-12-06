// Video languages: narration/script language, matching edge-tts voices, pacing and caption fonts.
// Client-safe (no server imports).

export interface LanguageInfo {
  code: string;
  label: string; // English name
  native: string;
  /** Speech pace for duration estimates: words/sec, or chars/sec when `byChars`. */
  rate: number;
  byChars?: boolean;
  /** CJK scripts: captions join tokens without spaces. */
  noSpaces?: boolean;
  voices: { id: string; label: string }[];
  /** Font used when burning captions (Noto, installed in the stitch image). */
  captionFont: string;
}

export const LANGUAGES: LanguageInfo[] = [
  { code: "en", label: "English", native: "English", rate: 2.5, captionFont: "Noto Sans", voices: [
    { id: "en-US-AndrewNeural", label: "Andrew (US, warm male)" },
    { id: "en-US-AvaNeural", label: "Ava (US, expressive female)" },
    { id: "en-US-GuyNeural", label: "Guy (US, documentary male)" },
    { id: "en-US-JennyNeural", label: "Jenny (US, friendly female)" },
    { id: "en-GB-RyanNeural", label: "Ryan (UK male)" },
    { id: "en-GB-SoniaNeural", label: "Sonia (UK female)" },
    { id: "en-IN-PrabhatNeural", label: "Prabhat (India male)" },
    { id: "en-IN-NeerjaNeural", label: "Neerja (India female)" },
  ] },
  { code: "hi", label: "Hindi", native: "हिन्दी", rate: 2.3, captionFont: "Noto Sans Devanagari", voices: [
    { id: "hi-IN-SwaraNeural", label: "Swara (female)" },
    { id: "hi-IN-MadhurNeural", label: "Madhur (male)" },
  ] },
  { code: "bn", label: "Bengali", native: "বাংলা", rate: 2.2, captionFont: "Noto Sans Bengali", voices: [
    { id: "bn-IN-TanishaaNeural", label: "Tanishaa (female)" },
    { id: "bn-IN-BashkarNeural", label: "Bashkar (male)" },
  ] },
  { code: "mr", label: "Marathi", native: "मराठी", rate: 2.1, captionFont: "Noto Sans Devanagari", voices: [
    { id: "mr-IN-AarohiNeural", label: "Aarohi (female)" },
    { id: "mr-IN-ManoharNeural", label: "Manohar (male)" },
  ] },
  { code: "ta", label: "Tamil", native: "தமிழ்", rate: 1.9, captionFont: "Noto Sans Tamil", voices: [
    { id: "ta-IN-PallaviNeural", label: "Pallavi (female)" },
    { id: "ta-IN-ValluvarNeural", label: "Valluvar (male)" },
  ] },
  { code: "te", label: "Telugu", native: "తెలుగు", rate: 1.9, captionFont: "Noto Sans Telugu", voices: [
    { id: "te-IN-ShrutiNeural", label: "Shruti (female)" },
    { id: "te-IN-MohanNeural", label: "Mohan (male)" },
  ] },
  { code: "ja", label: "Japanese", native: "日本語", rate: 7.5, byChars: true, noSpaces: true, captionFont: "Noto Sans CJK JP", voices: [
    { id: "ja-JP-NanamiNeural", label: "Nanami (female)" },
    { id: "ja-JP-KeitaNeural", label: "Keita (male)" },
  ] },
  { code: "zh", label: "Chinese (Mandarin)", native: "中文", rate: 4.8, byChars: true, noSpaces: true, captionFont: "Noto Sans CJK SC", voices: [
    { id: "zh-CN-XiaoxiaoNeural", label: "Xiaoxiao (female)" },
    { id: "zh-CN-YunxiNeural", label: "Yunxi (male)" },
  ] },
  { code: "ko", label: "Korean", native: "한국어", rate: 2.3, captionFont: "Noto Sans CJK KR", voices: [
    { id: "ko-KR-SunHiNeural", label: "SunHi (female)" },
    { id: "ko-KR-InJoonNeural", label: "InJoon (male)" },
  ] },
  { code: "es", label: "Spanish", native: "Español", rate: 2.7, captionFont: "Noto Sans", voices: [
    { id: "es-MX-DaliaNeural", label: "Dalia (Mexico, female)" },
    { id: "es-ES-AlvaroNeural", label: "Álvaro (Spain, male)" },
  ] },
  { code: "fr", label: "French", native: "Français", rate: 2.6, captionFont: "Noto Sans", voices: [
    { id: "fr-FR-DeniseNeural", label: "Denise (female)" },
    { id: "fr-FR-HenriNeural", label: "Henri (male)" },
  ] },
  { code: "de", label: "German", native: "Deutsch", rate: 2.3, captionFont: "Noto Sans", voices: [
    { id: "de-DE-KatjaNeural", label: "Katja (female)" },
    { id: "de-DE-ConradNeural", label: "Conrad (male)" },
  ] },
  { code: "pt", label: "Portuguese (Brazil)", native: "Português", rate: 2.6, captionFont: "Noto Sans", voices: [
    { id: "pt-BR-FranciscaNeural", label: "Francisca (female)" },
    { id: "pt-BR-AntonioNeural", label: "Antônio (male)" },
  ] },
  { code: "ar", label: "Arabic", native: "العربية", rate: 2.2, captionFont: "Noto Sans Arabic", voices: [
    { id: "ar-SA-ZariyahNeural", label: "Zariyah (female)" },
    { id: "ar-SA-HamedNeural", label: "Hamed (male)" },
  ] },
];

export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code);
export const DEFAULT_LANGUAGE = "en";

export function getLanguage(code: string | null | undefined): LanguageInfo {
  return LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];
}

export function isLanguage(code: unknown): code is string {
  return typeof code === "string" && LANGUAGE_CODES.includes(code);
}

/** Language a voice belongs to ("hi-IN-SwaraNeural" → "hi"). */
export function voiceLanguage(voice: string): string {
  return voice.split("-")[0]?.toLowerCase() ?? DEFAULT_LANGUAGE;
}

/** Keeps the chosen voice when it already speaks `lang`, else the language's first voice. */
export function voiceFor(lang: string, preferred?: string | null): string {
  const info = getLanguage(lang);
  if (preferred && voiceLanguage(preferred) === info.code) return preferred;
  return info.voices[0].id;
}

export const ALL_VOICES = LANGUAGES.flatMap((l) => l.voices.map((v) => ({ ...v, lang: l.code })));

/** Estimated spoken seconds for narration in a language (chars/sec for CJK, words/sec otherwise). */
export function speechSeconds(text: string, lang: string = DEFAULT_LANGUAGE): number {
  const t = text.trim();
  if (!t) return 0;
  const info = getLanguage(lang);
  if (info.byChars) {
    const chars = t.replace(/[\s、。，．！？!?,.「」『』（）()・…ー〜\-]/g, "").length;
    return chars / info.rate;
  }
  return t.split(/\s+/).length / info.rate;
}
