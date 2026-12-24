/**
 * Setting up BeeZilla: the steps, their words, and what may be chosen. Pure: no database, no
 * network, no model. The page (public/buzzy/setup.html) gets these from GET /api/buzzy/setup, so
 * the words live once, here.
 *
 * Two rules for every sentence (scripts/test-sweep-setup-steps.ts holds them):
 *   - it says what BeeZilla does today, or it says plainly that something is still being built;
 *   - it promises nothing a lawyer would have to check. "We aim to" is fine, "always" isn't.
 */
import type { AppAi } from "./appMode";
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
  /** In the app: what it answers with, from its own Settings window (appMode.ts). */
  ai?: AppAi;
}

export interface SetupPoint { name: string; text: string; /** Not there yet: shown with the words "Being built". */ building?: boolean }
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

/** The AI step's opening line in the app, for what its Settings window holds now. */
function appAiLead(facts: SetupFacts): string {
  const thinks = "BeeZilla thinks with an AI model";
  if (facts.ownKey) return `${thinks}, and yours is connected. You can change it here or later in Settings.`;
  if (facts.ai === "beezilla") return `${thinks}. This app is connected to your BeeZilla account, so it's ready. You can change that in the app's Settings window.`;
  if (facts.ai === "own") return `${thinks}. This app uses your own AI key, so it's ready. You can change that in the app's Settings window.`;
  if (facts.ai === "expired") return `${thinks}. Your account's sign-in on this computer has run out, so connect it again in the app's Settings window.`;
  return `${thinks}, and this app has none yet, so it can't answer. Connect one in the app's Settings window, or go on and do it later.`;
}

export function setupSteps(facts: SetupFacts): SetupStep[] {
  return [
    {
      id: "what", short: "Welcome", title: "Meet BeeZilla",
      lead: "BeeZilla is an AI agent that works for you. You say what you want, by voice or in writing, and it does the work on a board where you can follow every step.",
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
        facts.local
          ? { name: "On this computer", text: "What you make in this app stays on this computer. It goes to your BeeZilla account in the cloud when you choose Push to the cloud." }
          : { name: "Yours until you share it", text: "Your boards and conversations stay in your account unless you share them or choose Open." },
        { name: "None of its business", text: "Health, faith, family, politics and where you live: BeeZilla is meant to leave these alone unless you bring them up. " +
          (facts.local ? "The sorting that helps it do that is on its way." : "It already skips conversations that look private when it looks for shared work that fits yours. The rest of that sorting is on its way."), building: true },
        { name: "What does go out", text: "Whatever you write goes to the AI that answers you. You choose which AI that is in step 6." },
      ],
    },
    {
      id: "control", short: "Control", title: "You're in control",
      lead: "It's your work and your life. When you ask for something, BeeZilla gets on with it, also when the subject is private.",
      points: [
        { name: "Notes, not roadblocks", text: "Where we see a privacy risk, we leave a note beside your work on the board. It won't stop you, and it won't catch everything." },
        { name: "Your yes first", text: facts.local ? "Pushing anything to the cloud waits for your yes." : "Sharing a board, or switching to Open, waits for your yes." },
        { name: "The one limit", text: "BeeZilla isn't there to help anyone hurt somebody else." },
      ],
    },
    {
      id: "first", short: "You first", title: "What you want comes before what we want",
      lead: "BeeZilla is meant to earn a share when people sell to each other through it. That's a reason to be careful, so here is what we aim for.",
      points: [
        { name: "The better fit wins", text: "When a free way suits you better than a paid one, our aim is for BeeZilla to tell you, even though we'd earn nothing from it." },
        { name: "Side by side", text: "The plan is to show free and paid offers together, so you can judge for yourself.", building: true },
      ],
      note: "This is an aim we build toward, not a guarantee.",
    },
    {
      id: "pillars", short: "For you", title: "Three things it's being built to do for you",
      lead: "Privacy and control are the ground floor. These three stand on it.",
      points: [
        { name: "Efficiency", text: "Look for ways to get the same result with less work and less AI use.", building: true },
        { name: "Security", text: "Check what you've built for weak spots, once you say it may.", building: true },
        { name: "Opportunity", text: "Notice what you're good at, and help you offer it to others for money or honey, BeeZilla's own currency.", building: true },
      ],
    },
    {
      id: "ai", short: "Your AI", title: "Connect an AI",
      lead: facts.local ? appAiLead(facts) : facts.ownKey
        ? "BeeZilla thinks with an AI model, and yours is connected. You can change it here or later in Settings."
        : "BeeZilla thinks with an AI model. Bring your own, or start with what's here and connect one later.",
      points: facts.local
        ? [
            { name: "BeeZilla's AI", text: "Connect your BeeZilla account, and the app answers on our account, within your plan. What you write goes to the AI company we use." },
            { name: "Your own key", text: "Or use a key from an AI company. It's kept locked on this computer, and what you write goes to that company, under its rules." },
            { name: "A model on this computer", text: "If you run one yourself, choose \"My own key\" in the app's Settings window and give its address under Advanced." },
          ]
        : [
            { name: "Your own key", text: "Paste a key from an AI company. What you write then goes to that company, under its rules." },
            { name: "BeeZilla's AI", text: "Start right away on our account, with a daily limit. What you write goes to the AI company we use." },
          ],
      note: "Some companies learn from what you send, especially on free plans. Their terms say which.",
    },
    {
      id: "mode", short: "Mode", title: "Choose a mode",
      lead: facts.local
        ? "This is one setting for everything you do in this app. You can change it in Settings."
        : "This is one setting for everything you do here. You can change it in Settings.",
      points: [],
    },
    {
      id: "background", short: "Background", title: "How much may BeeZilla do between conversations?",
      lead: "Choose the most it may spend of the AI use you pay for each month.",
      points: [],
      note: "BeeZilla keeps your choice, and nothing spends it yet: working between conversations is still being built. You can change it in Settings." +
        (facts.local ? " This app works only while it's open: it doesn't start with your computer, and nothing goes on after you close it." : ""),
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
          : facts.ai === "own"
            ? "What you say out loud goes to that same AI, to be written down and read back. "
            : "What you say out loud goes to BeeZilla's speech AI, to be written down. ") +
        "BeeZilla can also do much less for you in this mode.",
    },
    {
      mode: "advocate", name: "Advocate", recommended: true,
      line: "For most people. Your work stays yours, and BeeZilla looks out for you.",
      does: [
        facts.local ? "Web lookups and the makers are on, where they're set up." : "Web lookups and the makers are on, as far as your plan goes.",
        ...(facts.local
          ? ["Your work stays on this computer unless you push it to the cloud.",
            "Looking through boards other people share, and sharing yours, happen on the website."]
          : ["It looks through boards other people chose to share, for work that could help you.",
            "Nobody sees a board of yours unless you share that board."]),
      ],
      building: [
        "Finding better ways to do what you already do.",
        "Offering what you're good at to others, once you've said yes.",
      ],
      aware: "Web lookups and makers send what they need to the companies that run them.",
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
        ? "The app on your computer has no one to share with, so Open works on the website only. Push what you want to share to the cloud, then choose Open there."
        : "Keep client work and private matters out of it. A second account is a good place for it.",
    },
  ];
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
    text: "Everything at 15, and a part is meant to help new people get started with AI.",
    thanks: "Thank you. That's how more people get to use this.",
  },
];

export const isStep = (v: unknown): v is StepId => (STEP_IDS as readonly unknown[]).includes(v);
export const isLevel = (v: unknown): v is Level => typeof v === "number" && (LEVELS as readonly number[]).includes(v);
