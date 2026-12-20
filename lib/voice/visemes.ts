/** Mouth poses for approximate English lip synchronization. */
export type MouthShape = "rest" | "closed" | "round" | "open" | "wide" | "fv" | "th";
export type MouthCue = { start: number; end: number; shape: MouthShape };
export type CharacterAlignment = {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
};

export function readAlignment(value: unknown): CharacterAlignment | undefined {
  if (!value || typeof value !== "object") return undefined;
  const a = value as Partial<CharacterAlignment>;
  const chars = a.characters;
  const starts = a.character_start_times_seconds;
  const ends = a.character_end_times_seconds;
  if (!Array.isArray(chars) || !Array.isArray(starts) || !Array.isArray(ends) ||
    chars.length === 0 || chars.length > 10000 || starts.length !== chars.length || ends.length !== chars.length) return undefined;
  if (!chars.every((char, i) => typeof char === "string" && char.length <= 8 &&
    Number.isFinite(starts[i]) && Number.isFinite(ends[i]) && starts[i] >= 0 && ends[i] >= starts[i] &&
    ends[i] <= 600 && (i === 0 || (starts[i] >= starts[i - 1] && ends[i] >= ends[i - 1])))) return undefined;
  return { characters: chars, character_start_times_seconds: starts, character_end_times_seconds: ends };
}

// The provider gives character times, not phonemes. Common spelling groups
// approximate English articulation; audio energy can additionally close rests.
const pairs: Record<string, MouthShape> = { th: "th", ph: "fv", ff: "fv", ee: "wide", ea: "wide", ie: "wide", oo: "round", ou: "round", ow: "round", oa: "round", oy: "round", sh: "round", ch: "round", wh: "round", ai: "wide", ay: "wide", au: "round", aw: "round" };
function single(character: string): MouthShape {
  if (/[mbp]/.test(character)) return "closed";
  if (/[fv]/.test(character)) return "fv";
  if (/[ouwq]/.test(character)) return "round";
  if (/[eiy]/.test(character)) return "wide";
  if (/[ah]/.test(character)) return "open";
  if (/[a-z]/.test(character)) return "open";
  return "rest";
}

export function buildMouthTimeline(alignment: CharacterAlignment): MouthCue[] {
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = alignment;
  const timeline: MouthCue[] = [];
  let i = 0;
  while (i < characters.length) {
    const char = characters[i].toLowerCase();
    const next = characters[i + 1]?.toLowerCase() ?? "";
    const pair = pairs[char + next];
    const endIndex = pair ? i + 1 : i;
    // In common silent-e words, hold the preceding consonant pose briefly.
    // This prevents a visibly pronounced E at the end of "like" or "make".
    const previousChar = characters[i - 1]?.toLowerCase() ?? "";
    const priorVowel = characters[i - 2]?.toLowerCase() ?? "";
    const silentE = char === "e" && !/[a-z]/.test(next) && /[bcdfgklmnprstvz]/.test(previousChar) && /[aiou]/.test(priorVowel);
    const shape = pair ?? (silentE ? single(previousChar) : single(char));
    const start = starts[i];
    const end = ends[endIndex];
    if (end > start) {
      const previous = timeline.at(-1);
      if (previous?.shape === shape && start - previous.end < 0.025) previous.end = end;
      else timeline.push({ start, end, shape });
    }
    i = endIndex + 1;
  }
  return timeline;
}

/** Sample against the audio clock so pause, slow replay and completion stay aligned. */
export function mouthAt(timeline: readonly MouthCue[], seconds: number): MouthShape {
  let low = 0;
  let high = timeline.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const cue = timeline[middle];
    if (seconds < cue.start) high = middle - 1;
    else if (seconds >= cue.end) low = middle + 1;
    else return cue.shape;
  }
  return "rest";
}
