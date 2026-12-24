/**
 * What trading between installs answers to a page. One shape per thing, and nothing in them ties two
 * things of somebody else together: no account, no install id, no exact track record, no time.
 */

export type NeedState = "asking" | "open" | "closed" | "stopped" | "ended";
export type SkillState = "asking" | "open" | "stopped";
export type OfferState = "waiting" | "yes" | "no" | "gone";
export type TradeState = "agreeing" | "making" | "delivered" | "done" | "returned" | "called_off";
/** "swap": only for work in return. */
export type Pay = "either" | "free" | "honey" | "swap";
export type Matters = "best" | "time" | "honey";

/** A track record as others see it: ranges only. */
export interface TrackRecord {
  delivered: string;
  rating: string | null;
}

export interface Split { maker: number; platform: number }

export interface NeedView {
  id: string; who: string; install: string; mine: boolean;
  skill: string; skillName: string; words: string;
  amount: number; days: number; pay: Pay; maxHoney: number | null;
  until: string; state: NeedState;
  /** Also (or only) for work in return. Which work is on `give`, and only on your own. */
  swap: "only" | "also" | null;
  /** Only on your own. */
  matters?: Matters;
  offers?: number;
  /** What you'd make in return. `on`: you still offer it, so new swaps can come in. */
  give?: { skill: string; skillName: string; on: boolean } | null;
}

export interface SkillView {
  id: string; mine: true; skill: string; skillName: string; words: string;
  /** For one piece. */
  honey: number; days: number; record: TrackRecord | null; until: string; state: SkillState;
  /** You also take work in return for it. */
  swaps: boolean;
  /** The name of the person's own flow it is made with. Theirs to see: nobody else gets a SkillView. */
  madeWith: string | null;
}

/** One of the person's own flows, for the person: its name, its steps, and the kind of work it is about. */
export interface FlowView { id: string; title: string; steps: string[]; skill: string | null }

export interface OfferView {
  id: string; needId: string | null; who: string; install: string; mine: boolean;
  category: string; skill: string; title: string; does: string;
  /** For the whole job. */
  honey: number; split: Split | null; record: TrackRecord | null; days: number;
  state: OfferState; tradeId: string | null; auto: boolean;
  /** How it is paid. A swap has honey 0 and is not free. */
  pay: "free" | "honey" | "swap";
  /** A swap made to you: what you would make in return, and what you'd ask for that in honey. Null on your own offers. */
  swap: { skill: string; skillName: string; title: string; days: number; worth: number } | null;
  /** Asking for less, once: what you may ask for, or what you asked and what came of it. Null on your own offers. */
  counter: { choices: CounterChoice[]; asked: CounterChoice | null; state: "asked" | "yes" | "no" | null } | null;
}
/** `value` is honey for the whole job, or pieces in a swap. */
export interface CounterChoice { value: number; words: string }

export interface IdeaView {
  id: string; needId: string; title: string; why: string;
  /** Best first. */
  offerIds: string[]; pick: string; category: string; askId: string | null;
}

export interface AskView {
  id: string; category: string; name: string; risk: number; line: string;
  /** Exactly what goes out, or happens, after a yes. */
  words: string;
  honey: number; canBeGeneral: boolean;
  needId: string | null; skillId: string | null; offerId: string | null; tradeId: string | null;
  at: string;
  /** Somebody asks for less than you offered. Asked each time, whatever was approved. */
  counter: boolean;
}

/** kind "talk": something BeeZilla only wants to say, so there is nothing to say yes to. `yes`: other words on the yes. */
export interface QuestionView { id: string; line: string; kind: "permission" | "talk"; detail: string; offerId: string | null; yes?: string }

export interface Delivery { title: string; pieces: number; note: string }

export interface TradeView {
  id: string; side: "buying" | "selling"; who: string; install: string;
  skill: string; title: string; honey: number; split: Split | null;
  state: TradeState; paused: boolean; turn: "you" | "them" | null;
  days: number; delivery: Delivery | null; why: string | null; stars: number | null;
  /** A swap: both parts, from where you stand. In one, `title` and `skill` are the seller's part. */
  swap: { make: PartView; get: PartView } | null;
  /** You can stop it now, and each side keeps its own. */
  canStop: boolean;
}
/** "making", "in" (BeeZilla keeps it, nobody has it yet) or "good" (the one it is for said so). */
export interface PartView {
  skill: string; title: string; days: number; state: "making" | "in" | "good"; stars: number | null;
  /** Only of the part you get. */
  record: TrackRecord | null; delivery: Delivery | null;
}

export interface NoteView { id: number; at: string; line: string }

export interface HoneyLine { at: string; delta: number; why: string; tradeId: string | null; after: number }

export interface Market {
  ok: true; locked: boolean; say?: string; trial: true; realTrading: boolean;
  honey: number; held: number;
  needs: NeedView[]; skills: SkillView[]; offers: OfferView[]; ideas: IdeaView[]; asks: AskView[];
  question: QuestionView | null; trades: TradeView[]; notes: NoteView[];
}

export interface Reply { status: number; body: Record<string, unknown> }
