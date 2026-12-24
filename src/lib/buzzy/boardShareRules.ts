/**
 * Who may see one shared board, as rules with no database in them (one helper at the end
 * writes the pause). boardShare.ts and pageShare.ts ask these; openBoards.ts pauses.
 *
 *            Lockdown            Advocate                      Open
 *   link     off, stops at once  on, after this board's yes    on, after its yes
 *   business off, stops at once  on, after its yes, with a team  the same
 *   world    off                 behind BZ_SHARE_WORLD         Open already shows every board
 *
 * The BeeZilla app on a computer has no public address: all three are off there.
 * docs/decisions/one-board-is-shared-on-its-own-yes.md; the table is held cell by cell by
 * scripts/test-sweep-board-share-choices.ts.
 */
import type { Sql } from "@/lib/db";
import { CONSUMER_ORIGIN } from "@/lib/product-hosts";
import type { PrivacyMode } from "./openBoards";

export type ShareKey = "link" | "business" | "world";
export type Audience = Exclude<ShareKey, "link">;
/** A yes can only be given in these: Lockdown shares nothing. */
export type YesMode = Exclude<PrivacyMode, "lockdown">;
export interface IncludeLine { key: "board" | "conversation"; label: string; detail: string }

const HOST = new URL(CONSUMER_ORIGIN).host;

export const isLocal = (env: Record<string, string | undefined>) => (env.BZ_RUNTIME ?? "").trim().toLowerCase() === "local";
/** Sharing one board with everyone is built and switched off until a deployment opens it. */
export const worldIsOpen = (env: Record<string, string | undefined>) => env.BZ_SHARE_WORLD === "1";

/**
 * The mode as stored. No row means the person never chose, which is Advocate (DEFAULT_MODE).
 * Anything else that isn't a mode is null: unreadable, and unreadable is closed.
 */
export function modeOf(stored: unknown): PrivacyMode | null {
  if (stored === null || stored === undefined) return "advocate";
  return stored === "advocate" || stored === "lockdown" || stored === "open" ? stored : null;
}

/**
 * Does the yes behind a share still count in the owner's mode of this moment?
 * A yes given in Open covers Open only. One given in Advocate, the narrower mode, also covers
 * Open. A paused share never counts: only a new yes takes the pause away.
 */
export function yesCounts(mode: PrivacyMode | null, madeIn: unknown, pausedAt: unknown): boolean {
  if (pausedAt) return false;
  if (mode === "open") return madeIn === "open" || madeIn === "advocate";
  return mode === "advocate" && madeIn === "advocate";
}

/** Why a share that was made is off, in words; "" while it is on. */
export function whyStopped(mode: PrivacyMode | null, madeIn: unknown, pausedAt: unknown): string {
  if (yesCounts(mode, madeIn, pausedAt)) return "";
  if (pausedAt) return "This was shared before. Lockdown stopped it, and it stays off until you say yes again.";
  if (mode === "lockdown") return "This was shared before. Lockdown stops it.";
  if (mode === "advocate") return "This was shared while you were in Open. It stopped when you left Open, and in Advocate it stays off until you say yes here.";
  return "This was shared before. It is off right now.";
}

export const SAYS = {
  lockdown: "Lockdown is on, so boards can't be shared. You can change the mode in Settings.",
  local: `Sharing works on ${HOST}. The BeeZilla app on a computer has no public address to share from. Push this conversation to the cloud (Settings, then Cloud), and share it on the website.`,
  unread: "Your privacy mode couldn't be read, so nothing is shared right now. Try again in a moment.",
  noTeam: "There's nobody on your team yet. To invite someone, press Share on a document BeeZilla made, then Selected team.",
  notOpenYet: "Not open yet. Sharing one board with everyone on BeeZilla is switched off for now.",
  openShowsAll: "You're in Open, so everyone signed in to BeeZilla can already see your boards. One board isn't separate.",
};
export const NAMES: Record<ShareKey, string> = { link: "By link", business: "My business", world: "The world" };

/** Who will be able to read it, said before the yes. */
export function whoReads(key: ShareKey, teamSize = 0): string {
  if (key === "link") return "Anyone who has the link can read it, without signing in.";
  if (key === "world") return "Everyone signed in to BeeZilla can find it and read it.";
  const now = teamSize === 1 ? "one person today" : `${teamSize} people today`;
  return `The people on your team can read it, signed in: ${now}. Whoever joins later can too, and whoever leaves can't.`;
}

/** A share the person made and did not stop, whether or not it works right now. */
export interface MadeShare {
  id: string;
  url: string;
  madeIn: string;
  pausedAt: string;
  since: string;
  updatedAt: string;
  /** What is in the copy it holds. */
  includes: IncludeLine[];
}
export interface ShareFacts {
  mode: PrivacyMode | null;
  local: boolean;
  worldOpen: boolean;
  /** Active, signed-up members of this person's own team. */
  teamSize: number;
  /** When Open started showing their boards; "" when it isn't. */
  openSince: string;
  /** What a copy made now would hold, and why one can't be made ("" when it can). */
  includes: IncludeLine[];
  cannotCopy: string;
  cannotCopyCode?: string;
  made: Partial<Record<ShareKey, MadeShare>>;
}
export interface ShareChoice {
  key: ShareKey;
  name: string;
  /** Others can read it right now. */
  on: boolean;
  /** The person can say yes (or update the copy) right now. */
  available: boolean;
  code: string;
  reason: string;
  since: string;
  who: string;
  /** While on: what is in the copy others read. Otherwise: what a copy made now would hold. */
  includes: IncludeLine[];
  /** The share behind it, also one that stopped working (`stopped` says why). */
  share: { id: string; url: string; updatedAt: string; stopped: string } | null;
}

/** The three choices on a board's Share, from the facts alone. */
export function boardShareChoices(f: ShareFacts): ShareChoice[] {
  return (["link", "business", "world"] as const).map((key): ShareChoice => {
    const made = f.made[key];
    const switchedOff = key === "world" && !f.worldOpen;
    const on = !f.local && !switchedOff && !!made && yesCounts(f.mode, made.madeIn, made.pausedAt);
    const base = {
      key, name: NAMES[key], who: whoReads(key, f.teamSize), on, since: on ? made!.since : "",
      includes: on ? made!.includes : f.includes,
      share: made ? { id: made.id, url: made.url, updatedAt: made.updatedAt, stopped: on ? "" : whyStopped(f.mode, made.madeIn, made.pausedAt) } : null,
    };
    const no = (code: string, reason: string): ShareChoice => ({ ...base, available: false, code, reason });
    if (f.local) return no("not_available_here", SAYS.local);
    if (f.mode === null) return no("mode_unread", SAYS.unread);
    if (f.mode === "lockdown") return no("privacy_lockdown", SAYS.lockdown);
    if (key === "world" && f.mode === "open") {
      return { ...no("open_shows_all", SAYS.openShowsAll), on: !!f.openSince, since: f.openSince, share: null };
    }
    if (switchedOff) return no("not_open_yet", SAYS.notOpenYet);
    if (key === "business" && f.teamSize < 1) return no("no_team", SAYS.noTeam);
    if (f.cannotCopy) return no(f.cannotCopyCode || "nothing_to_share", f.cannotCopy);
    return { ...base, available: true, code: "", reason: "" };
  });
}

/**
 * Lockdown stops every link and shared board of this person, and they stay stopped until a new
 * yes. Nothing is deleted. One statement, so either all of them stop or none.
 */
export async function pauseShares(sql: Sql, userId: string): Promise<void> {
  await sql`
    WITH links AS (
      UPDATE buzzy_page_shares SET paused_at = now()
      WHERE user_id = ${userId} AND revoked_at IS NULL AND paused_at IS NULL RETURNING 1
    ), boards AS (
      UPDATE buzzy_board_shares SET paused_at = now()
      WHERE user_id = ${userId} AND revoked_at IS NULL AND paused_at IS NULL RETURNING 1
    )
    SELECT (SELECT count(*) FROM links) + (SELECT count(*) FROM boards) AS paused`;
}
