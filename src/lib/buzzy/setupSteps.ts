/**
 * Setting up BeeZilla: the steps, their words, and what may be chosen. Pure: no database, no
 * network, no model. The page (public/buzzy/setup.html) gets these from GET /api/buzzy/setup, so
 * the words live once, here.
 *
 * Two rules for every sentence (scripts/test-sweep-setup-steps.ts holds them):
 *   - it says what BeeZilla does today, or it says plainly that something is still being built;
 *   - it promises nothing a lawyer would have to check. "We aim to" is fine, "always" isn't.
 */
import type { PrivacyMode } from "./openBoards";

export const STEP_IDS = ["what", "privacy", "control", "first", "pillars", "ai", "mode", "background"] as const;
export type StepId = (typeof STEP_IDS)[number];

/** How much of the person's monthly AI use BeeZilla may spend between conversations, in percent. */
export const LEVELS = [0, 3, 7, 10, 15, 20] as const;
export type Level = (typeof LEVELS)[number];

/** What is true for this person, on this copy of BeeZilla, right now. */
export interface SetupFacts {
  /** The app on a computer, not the website. */
  local: boolean;
  /** They saved an AI key of their own. */
  ownKey: boolean;
}

export interface SetupPoint {
  name: string;
  text: string;
  /** Not there yet: shown with the words "Being built". */
  building?: boolean;
  /** The part of it that isn't there yet, said under the text with the same words. */
  later?: string;
}
export interface SetupStep {
  id: StepId;
  /** One or two words on the arrow. */
  short: string;
  title: string;
  lead: string;
  points: SetupPoint[];
  /** A quieter line under the points. */
  note?: string;
}

export interface ModeChoice {
  mode: PrivacyMode;
  name: string;
  recommended: boolean;
  /** One line: who it suits. */
  line: string;
  /** What it does today, a sentence each. */
  does: string[];
  /** What is planned for it, said as planned. */
  building: string[];
  /** The thing to know before choosing it. */
  aware: string;
}

export interface LevelChoice { level: Level; name: string; text: string; warning?: string; thanks?: string }

/** Shown wherever a part is described that isn't there yet. */
export const BEING_BUILT = "Being built";

const WHAT_IT_IS = "BeeZilla is an AI agent that works for you. You say what you want, by voice or in writing, and it does the work on a board where you can follow every step.";

export function setupSteps(facts: SetupFacts): SetupStep[] {
  return [
    {
      id: "what", short: "Welcome", title: "Meet BeeZilla",
      lead: WHAT_IT_IS,
      points: [
        { name: "It remembers", text: "Pick up tomorrow where you stopped today." },
        { name: "It makes things", text: "Documents, pictures, music, 3D models and plans, depending on the mode you choose." },
        { name: "It keeps going", text: "The plan is for BeeZilla to look for better ways to do your work between conversations too. You decide how much.", building: true },
      ],
      note: "Eight short steps. Leave whenever you like: you can come back to them from Settings.",
    },
    {
      id: "privacy", short: "Privacy", title: "Privacy comes first",
      lead: "We design BeeZilla as if somebody were looking for a way to use your information against you. So the first question is what it doesn't need to know.",
      points: [
        { name: "Yours until you share it", text: "Your boards and conversations stay in your account unless you share them or choose Open." },
        { name: "None of its business", text: "Health, faith, family, politics and where you live: BeeZilla is meant to leave these alone unless you bring them up. It skips conversations that look personal when it looks for ways to help you, though it can miss some." },
        { name: "What does go out", text: "Whatever you write goes to the AI that answers you. You choose which AI that is in step 6." },
      ],
    },
    {
      id: "control", short: "Control", title: "You're in control",
      lead: "It's your work and your life. When you ask for something, BeeZilla gets on with it, also when the subject is private.",
      points: [
        { name: "Notes, not roadblocks", text: "Where we see a privacy risk, we leave a note beside your work on the board. It won't stop you, and it won't catch everything." },
        { name: "Your yes first", text: "Sharing a board, or switching to Open, waits for your yes." },
        { name: "The one limit", text: "BeeZilla isn't there to help anyone hurt somebody else." },
      ],
    },
    {
      id: "first", short: "You first", title: "What you want comes before what we want",
      lead: "BeeZilla is meant to earn a share when people sell to each other through it. That's a reason to be careful, so here is what we aim for.",
      points: [
        { name: "The better fit wins", text: "When a free way suits you better than a paid one, our aim is for BeeZilla to tell you, even though we'd earn nothing from it." },
        { name: "Side by side", text: "The Hive, where offers come in, shows free and paid ones together, so you can judge for yourself. It's practice for now, with made-up people." },
        { name: "Why we build it", text: "We want people who run BeeZilla on their own computers to be stronger than big corporations." },
      ],
      note: "This is an aim we build toward, not a guarantee.",
    },
    {
      id: "pillars", short: "For you", title: "Three things it does for you",
      lead: "Privacy and control are the ground floor. These three stand on it.",
      points: [
        { name: "Efficiency", text: "Look for ways to get the same result with less work and less AI use. Checkup, in Settings, shows where your AI use goes.", later: "Looking for those ways between conversations." },
        { name: "Security", text: "Check how your account is set up for weak spots, once you say it may.", later: "A check of your own projects and your computer." },
        { name: "Opportunity", text: "Notice what you're good at, and offer it to others for honey, BeeZilla's own currency, once you've said yes. It's practice for now, with made-up people and trial honey." },
      ],
    },
    {
      id: "ai", short: "Your AI", title: "Connect an AI",
      lead: facts.ownKey
        ? "BeeZilla thinks with an AI model, and yours is connected. You can change it here or later in Settings."
        : "BeeZilla thinks with an AI model. Bring your own, or start with what's here and connect one later.",
      points: facts.local
        ? [
            { name: "Your own key", text: "Paste a key from an AI company. What you write then goes to that company, under its rules." },
            { name: "A model on this computer", text: "If you run one yourself, choose \"Another provider\" and give its address." },
          ]
        : [
            { name: "Your own key", text: "Paste a key from an AI company. What you write then goes to that company, under its rules." },
            { name: "BeeZilla's AI", text: "Start right away on our account, with a daily limit. What you write goes to the AI company we use." },
          ],
      note: "Some companies learn from what you send, especially on free plans. Their terms say which.",
    },
    {
      id: "mode", short: "Mode", title: "Choose a mode",
      lead: "This is one setting for everything you do here. You can change it in Settings.",
      points: [],
    },
    {
      id: "background", short: "Background", title: "How much may BeeZilla do between conversations?",
      lead: "Choose the most it may spend of the AI use you pay for each month.",
      points: [],
      note: "BeeZilla keeps your choice, and nothing spends it yet: working between conversations is still being built. You can change it in Settings.",
    },
  ];
}

/** Lockdown, Advocate, Open: the recommended one in the middle. */
export function modeChoices(facts: SetupFacts): ModeChoice[] {
  return [
    {
      mode: "lockdown", name: "Lockdown", recommended: false,
      line: "For work that has to stay as private as BeeZilla can make it.",
      does: [
        "No web lookups, and no picture, music or 3D makers.",
        "Nothing goes to the Hive, and boards can't be shared.",
        facts.local
          ? "Nothing goes up to your cloud account. What you make on the website still comes down."
          : "Your work here is still kept in your BeeZilla account, because this is the website.",
      ],
      building: [],
      aware: "An outside AI you plug in still receives what you write, because that's how it answers you. " +
        (facts.ownKey
          ? "What you say out loud goes to that AI company too if BeeZilla can use it for voice, or voice is off. "
          : "What you say out loud goes to BeeZilla's speech AI, to be written down. ") +
        "BeeZilla can also do much less for you in this mode.",
    },
    {
      mode: "advocate", name: "Advocate", recommended: true,
      line: "For most people. Your work stays yours, and BeeZilla looks out for you.",
      does: [
        "Web lookups and the makers are on, as far as your plan goes.",
        "It looks for better ways to do what you already do, and asks before it follows one up.",
        "It offers what you're good at to others, once you've said yes. That's in the practice Hive for now, with made-up people.",
        "It looks through boards other people chose to share, for work that could help you.",
        "Nobody sees a board of yours unless you share that board.",
      ],
      building: [],
      aware: "Choosing Advocate here is your yes to BeeZilla looking through your finished work and what you often ask for, " +
        "to find things you could earn honey from or get done for less. " +
        "It leaves out what looks personal, but it can miss something. You can switch this off in Approvals. " +
        "Web lookups and makers send what they need to the companies that run them.",
    },
    {
      mode: "open", name: "Open", recommended: false,
      line: "For building in public: quick experiments that others can take further.",
      does: [
        "Everyone signed in to BeeZilla can see your boards, and the pictures, music and 3D models on them.",
        "They can build on your boards and send you changes. Yours only change when you accept.",
        "Leave Open and that sharing stops.",
      ],
      building: [],
      aware: facts.local
        ? "The app on your computer has no one to share with, so Open works on the website only."
        : "Keep client work and private matters out of it. A separate computer or a second account is a good place for it.",
    },
  ];
}

/**
 * What BeeZilla answers when somebody asks one of these while setting up by talking. setup-match.js
 * knows which question is which. What Google's terms say isn't here: those words stand in key-check.js.
 */
export function setupAnswers(facts: SetupFacts): Record<"beezilla" | "money" | "sell" | "stored" | "subscription" | "pick", string> {
  return {
    beezilla: WHAT_IT_IS,
    money: "Today, from paid plans: some things, like music, are part of those. In the practice Hive, BeeZilla also keeps a part of each sale, " +
      "in trial honey, which isn't money.",
    sell: "No part of BeeZilla sells it. Some of it does go out: what you write goes to the AI that answers you, and outside Lockdown, " +
      "web lookups and makers send what they need to the companies that run them" +
      (facts.local ? "." : ", and a visitor counter gets the address and title of the pages you open."),
    stored: facts.local
      ? "On this computer. It goes up to your cloud account only when you say so, and in Lockdown not at all. What you write also goes to the AI that answers you."
      : "In your BeeZilla account, with the website. What you write also goes to the AI that answers you.",
    subscription: "Not here. This box takes an API key, which AI companies sell separately from a subscription like ChatGPT's. " +
      (facts.local ? "You can also use a model that runs on this computer." : "You can also start with BeeZilla's AI."),
    pick: facts.local
      ? "If you have an API key, use that. If you run a model on this computer, choose \"Another provider\" and give its address."
      : "If you have an API key, use that: BeeZilla then answers on your own account. If you don't, go on with BeeZilla's AI and add a key later.",
  };
}

/** No level is recommended. Every line describes what the choice will allow, never what it brings in. */
export const LEVEL_CHOICES: readonly LevelChoice[] = [
  {
    level: 0, name: "Only when I ask",
    text: "BeeZilla answers you and does nothing in between.",
    warning: "At 0, BeeZilla won't look out for you between conversations. That leaves an assistant that answers questions, much like the others.",
  },
  { level: 3, name: "A light touch", text: "Room for the basics, now and then." },
  { level: 7, name: "A regular look", text: "Room for a real look at efficiency, security and opportunity." },
  { level: 10, name: "A close look", text: "Room to go deeper into all three." },
  { level: 15, name: "Going all in", text: "For complicated workflows, and for people who want to get the most out of what they make." },
  {
    level: 20, name: "Generous mode",
    text: "Everything at 15, and a part is meant for a fourth thing beside the three: helping new people get started with AI.",
    thanks: "Thank you. That's how more people get to use this. We want BeeZilla and the Hive to become a main way the world uses AI.",
  },
];

export const isStep = (v: unknown): v is StepId => (STEP_IDS as readonly unknown[]).includes(v);
export const isLevel = (v: unknown): v is Level => typeof v === "number" && (LEVELS as readonly number[]).includes(v);
