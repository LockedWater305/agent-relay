// Durations are for the finished audio, not a tempo, timestamp, or section length.
const FULL_SECONDS = 120;
const SHORT_SECONDS = 20;
const WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, half: 0.5,
};
const number = "(?:\\d+(?:\\.\\d+)?|half(?:\\s+a)?|a[n]?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
const minute = `${number}[\\s-]+(?:minutes?|mins?)`;
const middleHalf = `${number}[\\s-]+and[\\s-]+a[\\s-]+half[\\s-]+(?:minutes?|mins?)`;
const second = `(?:${number}[\\s-]+(?:seconds?|secs?)|\\d+(?:\\.\\d+)?\\s?s)`;
const span = `(?:${middleHalf}|${minute}(?:[\\s,-]+(?:and\\s+)?${second}|\\s+and\\s+a\\s+half)?|${second}|[0-9]{1,2}:[0-5][0-9])`;
const short = "preview|clip|sample|teaser|jingle|loop|sting|sound effect";
const work = `piece of music|music (?:preview|clip|sample|loop)|song|track|soundtrack|lullaby|tune|ballad|anthem|hymn|score|music|instrumental|soundscape|${short}`;
const section = /\b(?:intro(?:duction)?|outro|verse|chorus|bridge|section|pause|transition|interlude|silence|fade)(?:'s)?\s*$/i;
const total = new RegExp(`\\b(?:total(?:\\s+(?:duration|length|runtime))?|overall(?:\\s+(?:duration|length|runtime))?|duration|length|runtime)\\s*(?::|=|is\\s+|of\\s+|should\\s+be\\s+)?\\s*(${span})\\b(?![\\s-]+(?:each|apiece|per|for[\\s-]+each)\\b)`, "gi");
const adjective = new RegExp(`\\b(${span})\\b[\\s-]+((?:[a-z]+[\\s-]+){0,4}?)(${work})\\b`, "gi");
const afterWork = new RegExp(`\\b(?:${work}|it)(?:['’]s\\s+|(?:\\s*,\\s*|\\s+)(?:(?:(?:that|which)\\s+)?(?:should\\s+)?(?:lasts?|runs?|be|is)\\s+|that['’]s\\s+)?)(?:for\\s+)?(?:about\\s+|around\\s+|exactly\\s+)?(${span})\\b(?![:0-9]|[\\s-]+(?:of|intro|outro|verse|chorus|bridge|section|into|each|apiece|per|for[\\s-]+each)\\b)`, "gi");
const lengthSentence = new RegExp(`(?:^|[.!?]\\s+|[\\n;]\\s*)(?:about\\s+|around\\s+|exactly\\s+)?(${span})(?:\\s+long)?\\s*(?:[.!?]|$)`, "i");
const subordinate = new RegExp(`\\b(?:${work})\\b[^.!?\\n]{0,90}\\b(?:with|including|featuring|containing|followed by)\\b[^.!?\\n]{0,145}$`, "i");
const shortWork = new RegExp(`\\b(?:${short})\\b`, "i");
// Lengths attached to a reference track describe that example, not the new track.
const referenceCue = /\b(?:inspired by|based on|similar to|compared (?:with|to)|in the style of|(?:sounds?|feels?|music|song|track|piece) like|(?:the|my|your|our|their|this|that|its)\s+(?:existing|reference|previous|earlier|old|source|uploaded|example))\b[^.!?,;\n]{0,75}$/i;
const referenceModifier = /\b(?:existing|reference|previous|earlier|old|source|uploaded|example)\b/i;
const referenceBefore = (text: string, at: number) => referenceCue.test(text.slice(Math.max(0, at - 150), at));

function parseSpan(span: string): number {
  const clock = /^(\d+):([0-5]\d)$/.exec(span);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const middle = /^(.+?)[\s-]+and[\s-]+a[\s-]+half[\s-]+(?:minutes?|mins?)$/i.exec(span);
  if (middle) return ((WORDS[middle[1]!.toLowerCase()] ?? Number(middle[1])) + 0.5) * 60;
  const matches = span.matchAll(new RegExp(`(${number})(?:[\\s-]+(minutes?|mins?|seconds?|secs?)|\\s?s)\\b`, "gi"));
  let seconds = 0;
  for (const [, count, unit] of matches) {
    seconds += (WORDS[count!.toLowerCase().split(/\s+/)[0]!] ?? Number(count)) * (unit?.toLowerCase().startsWith("m") ? 60 : 1);
  }
  if (/\band a half$/i.test(span)) seconds += 30;
  return seconds;
}

/** Whole-track length. A setting from the caller beats prose; explicit section lengths do not. */
export function musicRequestSeconds(prompt: string, setting?: unknown): number {
  const clamp = (n: number) => Math.round(Math.max(3, Math.min(300, n)) * 1000) / 1000;
  if (typeof setting === "number" && Number.isFinite(setting) && setting > 0) return clamp(setting);
  const text = prompt.slice(0, 4100).replace(/[‐‑–—]/g, "-");
  for (const m of text.matchAll(total)) {
    if (!referenceBefore(text, m.index!) && !section.test(text.slice(Math.max(0, m.index! - 28), m.index))) return clamp(parseSpan(m[1]!));
  }
  for (const m of text.matchAll(adjective)) {
    if (referenceBefore(text, m.index!) || referenceModifier.test(m[2]!) || subordinate.test(text.slice(Math.max(0, m.index! - 125), m.index))) continue;
    // E.g. “the 3-second intro to the song” is not the total; “30 seconds of music” is.
    if (!/\b(?:intro(?:duction)?|outro|verse|chorus|bridge|section|pause|transition|interlude|silence|fade|of|with|to|into|from|before|after|each|apiece|per)\b/i.test(m[2]!.replace(/^of[\s-]+/i, ""))) {
      return clamp(parseSpan(m[1]!));
    }
  }
  for (const m of text.matchAll(afterWork)) {
    if (!referenceBefore(text, m.index!)) return clamp(parseSpan(m[1]!));
  }
  const separate = lengthSentence.exec(text);
  if (separate) return clamp(parseSpan(separate[1]!));
  // A full song with a jingle somewhere in it is still a song. A requested
  // preview/sample or explicit short track keeps the old small default.
  const kind = new RegExp(`\\b(?:(short)(?:\\s+[a-z]+){0,2}\\s+)?(${work})\\b`, "i").exec(text);
  const full = kind && /\b(?:full(?:-length)?|entire|complete|whole)(?:\s+[a-z]+){0,3}\s+$/i.test(text.slice(0, kind.index));
  return !full && kind && (kind[1] || shortWork.test(kind[2]!)) ? SHORT_SECONDS : FULL_SECONDS;
}

const MPEG1_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_KBPS = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SAMPLE_RATES = [44100, 48000, 32000];

/**
 * Measure audio from complete, consecutive MPEG Layer III frames at known offsets.
 * A Content-Length, Xing duration, HTTP 200 or requested length is not evidence
 * those frames arrived. Handles both CBR and VBR without decoding the waveform.
 */
export function mp3DurationMs(bytes: Buffer): number | null {
  let pos = 0;
  if (bytes.toString("ascii", 0, 3) === "ID3") {
    if (bytes.length < 10 || bytes[3]! < 2 || bytes[3]! > 4) return null;
    const size = bytes.subarray(6, 10);
    if (size.some(b => b > 127)) return null;
    pos = 10 + size.reduce((n, b) => n * 128 + b, 0) + (bytes[3] === 4 && (bytes[5]! & 16) ? 10 : 0);
  }

  let ms = 0, frames = 0, rate = 0, declaredFrames = 0;
  while (pos < bytes.length) {
    if (bytes.length - pos === 128 && bytes.toString("ascii", pos, pos + 3) === "TAG") break; // ID3v1 footer.
    if (pos + 4 > bytes.length) return null;
    const a = bytes[pos + 1]!, b = bytes[pos + 2]!;
    const version = (a >> 3) & 3;
    if (bytes[pos] !== 0xff || (a & 0xe6) !== 0xe2 || version === 1) return null;
    const mpeg1 = version === 3;
    const sampleRate = (SAMPLE_RATES[(b >> 2) & 3] ?? 0) / (mpeg1 ? 1 : version === 2 ? 2 : 4);
    const kbps = (mpeg1 ? MPEG1_KBPS : MPEG2_KBPS)[b >> 4] ?? 0;
    if (!sampleRate || !kbps || (rate && rate !== sampleRate)) return null;
    const samples = mpeg1 ? 1152 : 576;
    const frameBytes = Math.floor(samples * 125 * kbps / sampleRate) + ((b >> 1) & 1);
    if (pos + frameBytes > bytes.length) return null;
    rate = sampleRate;

    let infoFrame = false;
    if (!frames) {
      const mono = (bytes[pos + 3]! & 0xc0) === 0xc0;
      const sideInfo = mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
      const xing = pos + 4 + ((a & 1) ? 0 : 2) + sideInfo;
      const tag = bytes.toString("ascii", xing, xing + 4);
      if (xing + 12 <= pos + frameBytes && (tag === "Xing" || tag === "Info")) {
        infoFrame = true;
        if (bytes.readUInt32BE(xing + 4) & 1) declaredFrames = bytes.readUInt32BE(xing + 8);
      }
    }
    if (!infoFrame) ms += samples * 1000 / rate;
    frames++;
    pos += frameBytes;
  }
  return frames >= 2 && ms > 0 && declaredFrames <= frames ? Math.round(ms) : null;
}
