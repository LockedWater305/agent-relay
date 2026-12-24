/**
 * What somebody meant, while setting up BeeZilla by talking (docs/beezilla/SETUP-TALK.md).
 *
 * Pure: words in, one answer out. No page, no network, no AI model. The words come from a
 * transcriber, which mishears, so this only answers when the WHOLE sentence is something it
 * knows: a few polite words in front, one thing, a few polite words behind. Anything left over,
 * any "not" and any "maybe" means no choice was made.
 *
 *   matchSay(stepId, words, data) → { kind, … }
 *     next      go on, "skip this" too ({ yes: true } when it began with a yes: "yes, next")
 *     back      the step before
 *     later     do it another time: the step or all of setup, which only they can say
 *     goto      { id } another step
 *     mode      { mode }  "Lockdown", "the middle one" ({ yes: true }: "yes, Lockdown")
 *     level     { level } "ten percent", "the most generous"
 *     yes / no  { soft: true } for "okay", which may only mean "I heard you"; no may carry
 *               { mode } or { level }: the one they turned down
 *     repeat    say it again
 *     explain   { answer: "money" | "sell" | … (setupAnswers, setupSteps.ts) | mode | level | point |
 *               part: "lead" | "note" | about: "all" | "recommended" | "this" }
 *     stop      stop talking
 *     none      not sure; { why: "doubt" } when they aren't sure either
 *
 * `data` is what GET /api/buzzy/setup answers (steps, modes, levels), so names and numbers come
 * from there and an unknown one is never made up.
 */
(function (root) {
  "use strict";

  var NUMBERS = {
    zero: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
    eighteen: 18, nineteen: 19, twenty: 20,
  };
  var ORDER = { first: 0, "1st": 0, second: 1, "2nd": 1, third: 2, "3rd": 2, fourth: 3, "4th": 3, fifth: 4, "5th": 4, sixth: 5, "6th": 5, last: -1 };

  // Lower case, no punctuation, "don't" as "dont", "ten per cent" as "10 percent".
  function plain(text) {
    var t = String(text || "").toLowerCase().replace(/[\u2018\u2019'`]/g, "").replace(/%/g, " percent ")
      .replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\bper cent\b/g, "percent").trim();
    return t.split(" ").map(function (w) { return NUMBERS[w] === undefined ? w : String(NUMBERS[w]); }).join(" ");
  }

  // Polite words that carry no meaning of their own. Longer ones first, so "id like to" goes whole.
  function list(s) { return s.split("|").sort(function (a, b) { return b.length - a.length; }); }
  var FILLER = "um|uh|er|erm|hmm|well|so|ok|okay|alright|hey|hi|beezilla|please|actually|then|and|just|oh|ah";
  var ASK = "can you|could you|would you|will you|can we|could we|can i|could i|may i|i want to|i wanna|i would like to|id like to|lets|let us|let me|ill|i will|i want you to";
  var LEAD = list(FILLER + "|" + ASK);
  var PICK = list(FILLER + "|" + ASK + "|i want|i need|i would like|id like|i would like to have|id like to have|i think|i think i want|i think ill|i choose|i pick|" +
    "ill take|ill have|ill go with|ill go for|i will take|i will go with|go with|go for|take|have|use|pick|choose|select|try|do|give me|give it|allow|allow it|let it use|let it have|" +
    "set it to|set it on|put it on|put it at|put it to|put me on|put me in|make it|make that|turn on|switch to|switch it to|change to|change it to|go to|its|it is|i mean|i meant|i said|" +
    "how about|my choice is|the answer is|that would be|id go with|id say|definitely|the");
  var TRAIL = list("please|thanks|thank you|for me|then|now|i think|instead|beezilla|sounds good|sounds right|sounds fine|is fine|is good|will do|would be good|would be great|would be fine|for now|it is|ok|okay");

  // Take known words off the front and the back until nothing more comes off.
  function strip(t, lead) {
    for (var again = true; again && t;) {
      again = false;
      for (var i = 0; i < lead.length; i++) {
        if (t.indexOf(lead[i] + " ") === 0) { t = t.slice(lead[i].length + 1); again = true; break; }
      }
      for (var k = 0; k < TRAIL.length; k++) {
        if (t.length > TRAIL[k].length && t.slice(-TRAIL[k].length - 1) === " " + TRAIL[k]) { t = t.slice(0, -TRAIL[k].length - 1); again = true; break; }
      }
    }
    return t;
  }
  function one(alternatives) { return new RegExp("^(?:" + alternatives + ")$"); }

  var STOP = one("stop|stop it|stop that|stop talking|stop listening|stop now|stop reading|be quiet|quiet|shut up|hush|enough|thats enough|turn off the (?:mic|microphone)|turn the (?:mic|microphone) off|(?:mic|microphone) off|i want to stop|stop the talking|end this");
  var REPEAT = one("repeat|repeat that|repeat it|repeat this|again|say (?:that|it|this) again|say again|read (?:that|it|this) again|read again|once more|1 more time|one more time|come again|pardon|pardon me|sorry|what|what was that|what did you say|say that 1 more time|say that one more time|start this step again|i didnt (?:hear|catch|get) (?:that|it|you)|didnt (?:hear|catch|get) that|read it to me again|hear (?:that|it) again");
  var NEXT = one("next|next step|next 1|next one|the next step|next page|continue|go on|move on|carry on|keep going|go to the next step|go to the next one|go to next|go next|go forward|forward|ready|im ready|lets go|go|moving on|on to the next|on to the next step|on to the next one|whats next|im done|done|proceed|move forward|go to the next page|skip|skip it|skip this|skip that|skip this step|skip this 1|skip this one|skip the step|skip for now|skip it for now|pass|finish|im finished|start with beezilla");
  var BACK = one("back|go back|go back 1|go back one|go back a step|go back 1 step|go back one step|step back|back up|previous|previous step|the previous step|the step before|go to the previous step|go to the previous one|take me back|bring me back|back please|back 1|back one|how do i go back|go backwards");
  var LATER = one("later|do (?:it|this|that) later|choose later|decide later|decide (?:it|this|that) later|choose (?:it|this) later|maybe later|come back to (?:it|this) later|come back later|another time|some other time|leave (?:it|this) for later|finish (?:it |this |setup )?later|do the rest later|ill come back(?: later)?|come back(?: later)?");
  // "Okay" and "got it" may only mean "I heard you": a yes that goes on, never one that saves.
  var SOFT_YES = one("ok|okay|alright|all right|got it|good|great|fine|i see|understood|makes sense|cool|nice");
  var YES = one("yes|yeah|yep|yup|ya|sure|sure thing|correct|right|thats right|thats it|thats the 1|thats the one|thats correct|that is right|that is correct|absolutely|definitely|of course|exactly|perfect|sounds good|go ahead|do it|do that|yes do|use it|use this|use that|use that 1|use that one|use this one|save it|save that|yes use it|yes save it|yes do it|yes i do|yes i am|yes thats right|yes thats it|yes thats correct|yes that 1|yes that one|yes that|yes it is|i do|i agree|lets do it|lets do that|im sure|yes im sure|affirmative|please do|yes please do|yes go ahead");
  var NO = one("no|nope|nah|no no|no thanks|no thank you|not that|not that 1|not that one|not this|not this one|not this 1|no not that|no not that one|no not that 1|not it|thats not it|no thats not it|thats not right|no thats not right|thats wrong|no thats wrong|wrong|incorrect|no i dont|i dont|no it isnt|dont|dont do that|dont do it|dont use (?:it|that|this)|dont save (?:it|that|this)|no dont|no dont do that|cancel|cancel that|never mind|nevermind|forget it|not now|not right now|not yet|no not yet|not really|absolutely not|definitely not|i dont want (?:that|it|this)|i dont want (?:that|this) (?:1|one)|no i dont want that|i didnt say that|no i didnt say that|thats not what i said|no thats not what i said|leave it|keep it as it is|leave it as it is");

  var NEGATED = /\b(?:no|not|never|dont|doesnt|didnt|wont|wouldnt|cant|cannot|isnt|arent|wasnt|shouldnt|without|except|neither|nor|none|hate|avoid|against|anything but|rather than|other than|instead of|less|fewer|too much|nothing|nobody)\b/;
  var DOUBT = /\b(?:maybe|perhaps|possibly|probably|might|unsure|not sure|i guess|i suppose|dont know|no idea|either|whichever|whatever|or|between|kind of|sort of|wonder|wondering|confused|undecided|cant decide|havent decided|not certain)\b/;

  // A question about the page, as opposed to a polite order ("can you go back").
  var ASKING = /^(?:what|whats|how|why|which|who|whos|where|when|whats|is|are|am|does|do|did|will|would|can|could|should|tell me|explain|describe|say more|more about|i dont (?:understand|get)|i didnt understand|help me understand|remind me|meaning|the difference|difference)\b/;
  var POINTING = /\b(?:this|that|it|there|here|these|those|they|them|mean|means|meaning|difference|differences|step|page|mode|modes|choice|choices|option|options|percent)\b/;

  function modeName(mode, words) {
    // "lock down" and "locked down" are how a transcriber writes the name.
    if (mode === "lockdown") return /\block(?:ed)? ?down\b/.test(words);
    if (mode === "advocate") return /\b(?:advocate|advocates|advocacy)\b/.test(words);
    if (mode === "open") return /\bopen\b(?! (?:source|up|the|my|a|an)\b)/.test(words);
    return false;
  }
  function exactMode(mode) {
    var name = mode === "lockdown" ? "lock ?down|locked down" : mode === "advocate" ? "advocates?|advocacy" : "open";
    return one("(?:the )?(?:" + name + ")(?: mode| 1| one| option)?");
  }

  function modesIn(data) { return data && Array.isArray(data.modes) ? data.modes : []; }
  function levelsIn(data) { return data && Array.isArray(data.levels) ? data.levels : []; }
  function stepsIn(data) { return data && Array.isArray(data.steps) ? data.steps : []; }

  // "the middle one", "the second", "option two": a place in a row of `n`. −1 when it isn't one.
  function place(t, n, numbered) {
    var core = t.replace(/^the /, "").replace(/ (?:one|1|mode|option|choice)$/, "");
    if (/^(?:middle|center|centre|1 in the middle|one in the middle)$/.test(core)) return n % 2 ? (n - 1) / 2 : -1;
    if (/^(?:left|1 on the left|one on the left|on the left|top|1 at the top|one at the top|at the top)$/.test(core)) return 0;
    if (/^(?:1 on the right|one on the right|on the right|bottom|1 at the bottom|one at the bottom|at the bottom)$/.test(core)) return n - 1;
    if (ORDER[core] !== undefined) { var at = ORDER[core]; return at < 0 ? n - 1 : at < n ? at : -1; }
    var m = numbered && /^(?:number|option|choice) (?:(\d)|one)$/.exec(t);
    if (m) { var i = m[1] ? Number(m[1]) - 1 : 0; return i >= 0 && i < n ? i : -1; }
    return -1;
  }

  function pickMode(t, data) {
    var modes = modesIn(data);
    for (var i = 0; i < modes.length; i++) if (exactMode(modes[i].mode).test(t)) return modes[i].mode;
    if (/^(?:the )?(?:recommended|1 you recommend|one you recommend|suggested|usual)(?: one| 1| mode)?$/.test(t) || /^(?:what|whatever|whichever) you recommend$/.test(t)) {
      for (var r = 0; r < modes.length; r++) if (modes[r].recommended) return modes[r].mode;
    }
    var at = place(t, modes.length, true);
    return at >= 0 ? modes[at].mode : "";
  }

  function pickLevel(t, data) {
    var levels = levelsIn(data), has = function (n) { return levels.some(function (l) { return l.level === n; }); };
    var m = /^(?:up to |at most |a maximum of |max )?(\d{1,3})(?: percent)?$/.exec(t);
    if (m) return has(Number(m[1])) ? Number(m[1]) : null;
    for (var i = 0; i < levels.length; i++) {
      var name = plain(levels[i].name).replace(/^(?:a|the) /, "");
      if (t.replace(/^(?:a|the) /, "").replace(/ (?:one|1|option)$/, "") === name) return levels[i].level;
    }
    var numbers = levels.map(function (l) { return l.level; });
    if (!numbers.length) return null;
    if (/^(?:the )?(?:most generous|generous|generous mode|most|maximum|max|highest|biggest|all of it|as much as (?:you can|possible))(?: one| 1| mode| option)?$/.test(t)) return Math.max.apply(null, numbers);
    if (/^(?:the )?(?:lowest|least|minimum|smallest)(?: one| 1| option)?$/.test(t)) return Math.min.apply(null, numbers);
    // Said with a "not" in it, and still one plain choice: nothing between conversations.
    if (has(0) && /^(?:nothing(?: at all)?|none(?: at all)?|not at all|never|zero|nothing in (?:the background|between)|nothing in the background at all|no background(?: work| use)?|(?:dont )?do nothing(?: in (?:the background|between))?|dont do anything(?: in (?:the background|between)| between conversations| on your own| by yourself)?|nothing between conversations|only when i ask(?: you)?|only if i ask(?: you)?|when i ask)$/.test(t)) return 0;
    var at = place(t, levels.length, false);   // "number three" could be 3 percent or the third
    return at >= 0 ? levels[at].level : null;
  }

  // The words a step goes by. Said with "go to" or "step" in front, never alone.
  function pickStep(t, data) {
    var steps = stepsIn(data);
    var m = /^(?:(?:go|jump|skip|take me|bring me|get|move|switch) (?:back )?(?:to )?)?(?:the )?step (?:number )?(\d{1,2}|one)$/.exec(t);
    if (m) { var n = m[1] === "one" ? 1 : Number(m[1]); return n >= 1 && n <= steps.length ? steps[n - 1].id : ""; }
    if (/^(?:start over|start again|start from the (?:beginning|start|top)|(?:go )?back to the (?:start|beginning)|go to the (?:start|beginning|first step)|from the (?:beginning|start|top))$/.test(t)) return steps.length ? steps[0].id : "";
    if (/^(?:go|jump|skip|take me|bring me) to the (?:end|last step)$/.test(t)) return steps.length ? steps[steps.length - 1].id : "";
    m = /^(?:(?:go|jump|skip|take me|bring me|get me|move) (?:back )?to|show me) (?:the )?(.+?)(?: (?:step|page|part|section))?$/.exec(t);
    if (!m) return "";
    var name = m[1].replace(/^(?:my|your) /, "");
    if (/^(?:start|beginning|welcome)$/.test(name)) return steps.length ? steps[0].id : "";
    for (var i = 0; i < steps.length; i++) {
      var s = steps[i], short = plain(s.short), bare = short.replace(/^(?:my|your) /, "");
      if (name === short || name === bare || name === s.id || name === bare + "s" || name === plain(s.title)) return s.id;
    }
    return "";
  }

  // The ordinary questions, which have an answer of their own on every step. "google" is answered with
  // the words in key-check.js, "pick" is only a question about the AI.
  var MINE = "(?:data|information|info|boards?|work|stuff|conversations?|chats?|files?|things)";
  var TOPICS = [
    ["beezilla", /^(?:what|whats|who|whos)(?: exactly)?(?: is| are)? (?:beezilla|you)(?: exactly)?$/],
    ["money", /\bhow (?:do|does|will|would|can) (?:you|beezilla|it|this) (?:guys )?(?:make|earn|get) (?:its |your |any )?(?:money|paid)\b|\bbusiness model\b|\b(?:take|takes|get|keep|keeps) (?:a|any|your) (?:cut|share|fee|commission|percentage)\b/],
    ["sell", new RegExp("\\b(?:sell|sells|selling|sold)\\b.*\\b" + MINE + "\\b|\\b" + MINE + "\\b.*\\b(?:sell|sells|selling|sold)\\b")],
    ["stored", new RegExp("\\bwhere\\b.*\\b" + MINE + "\\b.*\\b(?:stored|kept|saved|held|live|lives)\\b|\\bwhere (?:do|does|will) (?:you|beezilla|it) (?:store|keep|save)\\b")],
    ["subscription", /\b(?:subscription|chatgpt|chat gpt|claude pro|claude max)\b/],
    ["google", /\b(?:google|googles|gemini)\b.*\b(?:train|trains|training|learn|learns|read|reads|use|uses|keep|keeps|see|sees|improve)\b/],
  ];
  function topic(t, stepId) {
    for (var i = 0; i < TOPICS.length; i++) if (TOPICS[i][1].test(t)) return TOPICS[i][0];
    return stepId === "ai" && /\b(?:which|what|who)\b.*\b(?:pick|choose|use|take|best|recommend)\b/.test(t) && /\b(?:should|best|recommend)\b/.test(t) ? "pick" : "";
  }

  var DULL = /^(?:what|whats|which|where|with|this|that|there|here|they|them|does|have|from|your|yours|about|when|will|would|could|should|beezilla|thing|things|step|page|mean|means|like|more|tell|explain|work|works|first|the|and|you|can|how|who|why|for|are|was|but|not|its|has|had|get|got|our|out|any|all|one|did|say|see|use|new|now|own)$/;
  // Another word for one that is on the page.
  var SAME = { warn: "note", warned: "note", warning: "note", alert: "note", train: "learn", trained: "learn", money: "honey" };
  function big(text) {
    return plain(text).split(" ").filter(function (w) { return /^\d+$/.test(w) || w.length > 2 && !DULL.test(w); })
      .map(function (w) { w = w.length > 3 ? w.replace(/s$/, "") : w; return SAME[w] || w; });
  }

  // What the question is about, or null when nothing on this page answers it.
  function subject(t, step, stepId, data) {
    var modes = modesIn(data), levels = levelsIn(data), i;
    var known = topic(t, stepId);
    if (known && (known === "google" || data && data.answers && data.answers[known])) return { answer: known };
    var named = modes.filter(function (m) {
      // "open" is an everyday word: as a name only on the mode step, or said as "open mode".
      return modeName(m.mode, t) && (m.mode !== "open" || stepId === "mode" || /\bopen mode\b/.test(t));
    });
    if (named.length === 1) return { mode: named[0].mode };
    if (named.length > 1) return { about: "all" };
    if (/\b(?:recommend|recommended|recommendation|best|should i|usual|most people)\b/.test(t) && (stepId === "mode" || stepId === "background")) return { about: "recommended" };
    if (stepId === "background") {
      var m = /\b(\d{1,3})\b/.exec(t);
      if (m && levels.some(function (l) { return l.level === Number(m[1]); })) return { level: Number(m[1]) };
      for (i = 0; i < levels.length; i++) if (t.indexOf(plain(levels[i].name).replace(/^(?:a|the) /, "")) >= 0) return { level: levels[i].level };
    }
    if (/\b(?:difference|differences|choices|options|modes)\b/.test(t) && (stepId === "mode" || stepId === "background")) return { about: "all" };
    if (step) {
      var asked = big(t), best = -1, most = 0;
      (step.points || []).forEach(function (p, at) {
        var name = big(p.name), body = big(p.text), n = 0;
        asked.forEach(function (w) { if (name.indexOf(w) >= 0) n += 2; else if (body.indexOf(w) >= 0) n += 1; });
        if (n > most) { most = n; best = at; }
      });
      if (best >= 0 && most > 0) return { point: best };
      // Not in a point: the title is what the whole page is about, the lines above and below are said alone.
      var has = function (text) { var there = big(text); return asked.some(function (w) { return there.indexOf(w) >= 0; }); };
      if (has(step.title)) return { about: "this" };
      if (has(step.lead)) return { part: "lead" };
      if (step.note && has(step.note)) return { part: "note" };
    }
    return POINTING.test(t) ? { about: "this" } : null;
  }

  function matchSay(stepId, words, data) {
    var raw = String(words || ""), all = plain(raw);
    if (!all) return { kind: "none" };
    if (all.split(" ").length > 24) return { kind: "none", why: "long" };
    var steps = stepsIn(data), step = null, i;
    for (i = 0; i < steps.length; i++) if (steps[i].id === stepId) step = steps[i];
    var t = strip(all, LEAD), tight = strip(all, PICK);
    var is = function (re) { return re.test(all) || re.test(t); };

    if (is(STOP)) return { kind: "stop" };
    if (is(REPEAT)) return { kind: "repeat" };
    if (is(BACK)) return { kind: "back" };
    if (is(LATER)) return { kind: "later" };
    if (is(NO)) return { kind: "no" };
    if (is(YES)) return { kind: "yes" };
    if (is(SOFT_YES)) return { kind: "yes", soft: true };
    if (is(NEXT)) return { kind: "next" };

    var picked = function (s) {
      if (stepId === "mode") { var m = pickMode(s, data); if (m) return { kind: "mode", mode: m }; }
      if (stepId === "background") { var l = pickLevel(s, data); if (l !== null) return { kind: "level", level: l }; }
      return null;
    };
    // The choice as said ("the middle one"), then with the polite words off it.
    var hit = picked(all) || picked(t) || picked(tight);
    if (hit) return hit;

    // "Yes, Lockdown", and "No, Lockdown." The pause after the no is what makes it a correction;
    // "no Lockdown" turns it down.
    var after = /^\s*(yes|yeah|yep|yup|sure)[\s,.;:!\u2013\u2014-]+(.+)$/i.exec(raw) ||
      /^\s*(no|nope)\s*(?:[,.;:!\u2013\u2014-]|\bi (?:said|mean|meant|want|wanted)\b)\s*(.+)$/i.exec(raw);
    if (after) {
      var rest = plain(after[2]), yes = !/^no/i.test(after[1]);
      if (rest && !NEGATED.test(rest) && !DOUBT.test(rest)) {
        var again = picked(rest) || picked(strip(rest, PICK));
        if (again) { if (yes) again.yes = true; return again; }
        if (yes && NEXT.test(strip(rest, LEAD))) return { kind: "next", yes: true };
      }
      if (yes && (YES.test(rest) || YES.test(strip(rest, LEAD)))) return { kind: "yes" };
      if (!yes && (NO.test(rest) || NO.test(strip(rest, LEAD)))) return { kind: "no" };
    }

    var to = pickStep(all, data) || pickStep(t, data);
    if (to) return { kind: "goto", id: to };

    // A question, unless it was an order said politely (those had their chance above).
    var question = ASKING.test(all) || ASKING.test(strip(all, list(FILLER))) || /\?\s*$/.test(raw);
    if (question) {
      var about = subject(all, step, stepId, data);
      if (about) { about.kind = "explain"; return about; }
      return { kind: "none" };
    }

    // From here on nothing is ever chosen. A "not" with a name in it turns that one down.
    if (DOUBT.test(all)) return { kind: "none", why: "doubt" };
    if (NEGATED.test(all)) {
      if (stepId === "mode") {
        var off = modesIn(data).filter(function (m) { return modeName(m.mode, all); });
        if (off.length === 1) return { kind: "no", mode: off[0].mode };
      }
      if (stepId === "background") {
        var n = /^(?:.* )?(?:not|dont want|dont use|no) (\d{1,3})(?: percent)?$/.exec(strip(all, []));
        if (n && levelsIn(data).some(function (l) { return l.level === Number(n[1]); })) return { kind: "no", level: Number(n[1]) };
      }
    }
    return { kind: "none" };
  }

  root.BeeZillaSetupMatch = { matchSay: matchSay, plain: plain };
})(typeof window !== "undefined" ? window : globalThis);
