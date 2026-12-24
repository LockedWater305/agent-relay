/**
 * What trading between installs answers to a page. One shape per thing, and nothing in them ties two
 * things of somebody else together: no account, no install id, no exact track record, no time.
 */

export type NeedState = "asking" | "open" | "closed" | "stopped" | "ended";
export type SkillState = "asking" | "open" | "stopped";
export type OfferState = "waiting" | "yes" | "no" | "gone";
export type TradeState = "agreeing" | "making" | "delivered" | "done" | "returned" | "called_off";
export type Pay = "either" | "free" | "honey";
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
  /** Only on your own. */
  matters?: Matters;
  offers?: number;
}

export interface SkillView {
  id: string; mine: true; skill: string; skillName: string; words: string;
  /** For one piece. */
  honey: number; days: number; record: TrackRecord | null; until: string; state: SkillState;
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
}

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
}

/** kind "talk": something BeeZilla only wants to say, so there is nothing to say yes to. `yes`: other words on the yes. */
export interface QuestionView { id: string; line: string; kind: "permission" | "talk"; detail: string; offerId: string | null; yes?: string }

export interface Delivery { title: string; pieces: number; note: string }

export interface TradeView {
  id: string; side: "buying" | "selling"; who: string; install: string;
  skill: string; title: string; honey: number; split: Split | null;
  state: TradeState; paused: boolean; turn: "you" | "them" | null;
  days: number; delivery: Delivery | null; why: string | null; stars: number | null;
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
