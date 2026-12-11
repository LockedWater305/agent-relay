import { isMusicRequest } from "./intent";

// Only an explicit order for another version. A mention, question, or artist
// instruction inside the earlier track is not authorization to make a second.
const again = /^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:make|generate|create|compose|produce|render|give)(?:\s+me)?\s+(?:(?:a|the)\s+)?(?:another|second|new version|alternative|different version)(?:\s+(?:one|track|song|version|piece(?: of music)?))?(?:\s+(?:of (?:it|that|the same track)|in the same style))?[.!?]?$/i;
const namedDestination = /(?:https?:\/\/|\bwww\.|\b(?:suno|mureka|udio)\b)/i;

export function isMusicContinuation(message: string): boolean {
  return /^.{1,120}$/.test(message.trim()) && again.test(message.trim());
}

export function priorMusicBrief(message: string, turns: ReadonlyArray<{ role: string; content: string }>): string | null {
  if (!isMusicContinuation(message) || turns.at(-1)?.role !== "assistant") return null;
  let cursor = turns.length - 1;
  // A prior run must be immediately adjacent. Skip only consecutive explicit
  // "make another" pairs, never an intervening question, draft or choice.
  while (cursor >= 1 && turns[cursor]?.role === "assistant" && turns[cursor - 1]?.role === "user") {
    const prior = turns[cursor - 1]!.content.trim();
    if (!isMusicContinuation(prior)) {
      return isMusicRequest(prior) && !namedDestination.test(prior) ? prior : null;
    }
    cursor -= 2;
  }
  return null;
}
