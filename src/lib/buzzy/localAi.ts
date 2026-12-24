/**
 * The app on a computer (BZ_RUNTIME=local) can be open with no AI behind it: no account or key
 * connected yet, or a BeeZilla sign-in that ran out. The website always has one, so its call would
 * go out with an empty key: the words leave the computer, the provider answers 401, and the person
 * goes looking for a key they never had. Asked before a call, so nothing is sent and the reason
 * given is the right one. Always null on the website.
 */
import { isLocalRuntime } from "./cloudSync";
import { TOKEN_PREFIX } from "./inferenceToken";

/** A model running on this computer (Ollama and the like) needs no key. */
export const MODEL_ON_THIS_COMPUTER = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

export interface NoAi { code: "managed_expired" | "no_ai"; says: string }

const env = (key: string) => (process.env[key] ?? "").trim();

/**
 * Has this pass of a BeeZilla account run out? It lasts minutes, and the app is open for hours: what
 * was good when the engine started is refused later. Anything that isn't such a pass never lapses.
 */
export function passLapsed(token: string, now = Date.now()): boolean {
  const [prefix, claims] = token.split(".");
  if (prefix !== TOKEN_PREFIX || !claims) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(claims, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof exp === "number" && exp * 1000 <= now;
  } catch {
    return false; // not readable here: the gateway decides
  }
}

export function noLocalAi(): NoAi | null {
  if (!isLocalRuntime()) return null;
  if (env("BZ_MANAGED_EXPIRED") === "1" || passLapsed(env("BZ_CHAT_KEY"))) {
    return {
      code: "managed_expired",
      says: "Your BeeZilla sign-in on this computer has expired, so nothing was sent. Open Settings and reconnect, then send it again.",
    };
  }
  if (env("BZ_CHAT_KEY") || MODEL_ON_THIS_COMPUTER.test(env("BZ_CHAT_BASE_URL"))) return null;
  return {
    code: "no_ai",
    says: "No AI is connected to BeeZilla on this computer yet, so nothing was sent. Open Settings and connect your BeeZilla account or add your own AI key, then send it again.",
  };
}

/** Thrown instead of a request that would leave with no key. Its message is for the person. */
export class NoLocalAi extends Error {
  readonly code: string;
  constructor(why: NoAi) {
    super(why.says);
    this.name = "NoLocalAi";
    this.code = why.code;
  }
}

/** Does this app's AI come from the person's BeeZilla account (and so from its plan)? */
export function managedHere(): boolean {
  return isLocalRuntime() && env("BZ_MUSIC_VIA_GATEWAY") !== "" && env("BZ_CHAT_KEY") !== "";
}
