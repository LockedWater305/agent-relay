/** The side band is a question, never a tool or confirmation. It neither
 * executes another request nor resumes a step waiting for consent. */
export interface LiveClarification {
  attemptId: string;
  sessionId: string;
  question: string;
}

const MARKER = "OPTIONAL_FOLLOW_UP";
const OWN_READS = new Set([
  "calculate", "plan_dates", "lookup_market_rate", "search_knowledge", "search_inspiration", "open_item", "search_my_work",
  "check_paper", "check_paper_dates", "check_paper_money", "check_paper_parties", "compare_paper_versions",
]);
const PUBLIC_READS = new Set(["web_search", "read_web_page", "fetch_website"]);
const LOCAL_DRAFTS = new Set(["render_document", "render_sheet", "render_presentation"]);

/** "Ask me while you work" is not "interview me before you start". */
export function asksForParallelClarification(message: string): boolean {
  return /\bask (?:me |us )?(?:(?:a few|some|one|any|follow-up) )?questions?\b[^.?!\n]{0,65}\b(?:while|as) (?:you|it|the agent|BeeZilla) (?:are |is )?(?:work(?:s|ing)?|act(?:s|ing)?|go(?:es|ing)?|continue(?:s)?|build(?:s|ing)?|draft(?:s|ing)?|research(?:es|ing)?)\b/i.test(message);
}

export function skipsParallelClarification(message: string): boolean {
  return /\b(?:no (?:more )?questions|stop asking|skip (?:the |any |these )?questions|don['’]?t ask(?: me| us)? (?:any |more )?questions|without (?:any )?questions)\b/i.test(message);
}

/** The opt-in labels already-authorized work; it changes no tool decision.
 * Require *all* operations in the initial plan to be independent / covered. */
export function canClarifyDuring(
  names: string[],
  allowed: (name: string) => boolean,
  options: { publicResearch: boolean; localDraft: boolean },
): boolean {
  return names.length > 0 && names.every((name) => allowed(name) && (
    OWN_READS.has(name) ||
    (options.publicResearch && PUBLIC_READS.has(name)) ||
    (options.localDraft && LOCAL_DRAFTS.has(name))
  ));
}

export const LIVE_CLARIFICATION_NOTE =
  "For the initial answer ONLY: when you are about to do independently useful reading or prepare a local draft already asked for, " +
  "you may ask ONE optional preference whose answer can improve a later revision but is not needed for the steps you are calling. " +
  "Go ahead with the useful work in the same response. If there is such a preference, put a single plain-text line " +
  "`OPTIONAL_FOLLOW_UP: [your question?]` in the text beside your tool calls; do not print it in the final reply. " +
  "This is optional. Do not ask about something already known. Never use it for approval, a required fact or input, access, secrets, payment, " +
  "permission, a recipient, a safety or legal decision, or for any irreversible action. Do not guess what they would answer, promise a later action, " +
  "or use this channel on a step that needs their answer to proceed. Leave an explicit placeholder for a non-required detail in a draft if needed.";

/** Only the reserved line of the model's initial tool response is eligible.
 * Nothing from a later tool result is a live question. Return the other prose
 * separately so no control marker reaches voice, final reply, or history. */
export function splitLiveClarification(text: string): { prose: string; question: string | null } {
  let question: string | null = null;
  let markers = 0;
  const prose = text.split(/\r?\n/).filter((line) => {
    if (!line.trimStart().startsWith(MARKER + ":")) return true;
    markers++;
    const q = line.trimStart().slice(MARKER.length + 1).trim();
    const hasAsciiControl = Array.from(q).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
    if (hasAsciiControl || q.length < 8 || q.length > 220 || !/^[^?]+\?$/.test(q) || /[<>\u202a-\u202e\u2066-\u2069]|https?:\/\/|[\w.%-]+@[\w.-]+\.[a-z]{2,}/i.test(q)) return false;
    // Consent, protected decisions and credentials never belong in this box.
    if (/\b(approve|approval|authorize|authorization|consent|permission|confirm|password|passcode|secret|credentials?|api key|access token|payment|credit card|card number|billing|publish|send to|recipient|legal)\b/i.test(q)) return false;
    question = q;
    return false;
  }).join("\n");
  return { prose: markers ? prose.trim() : text, question: markers === 1 ? question : null };
}
