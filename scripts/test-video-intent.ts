/**
 * Intent tests for the video lane.
 *
 * The failure this pins is the one the kit brief names: a video request that the
 * model talks itself out of. Every order below must resolve to a recipe and start
 * a job; every question below must stay a conversation. The topic assertion is
 * separate and just as important — the kit renders what it is given, so "make me an
 * infographic about the water cycle" must not arrive as "make me an infographic".
 *
 * Run: npx tsx scripts/test-video-intent.ts
 */
import { declinesGeneratedVideo, isVideoRequest, videoAsk } from "../src/lib/buzzy/intent";

let failures = 0;
function expect(label: string, actual: boolean, want: boolean) {
  if (actual === want) console.log(`  ok   ${label}`);
  else {
    failures += 1;
    console.error(`  FAIL ${label} — got ${actual}, want ${want}`);
  }
}
function expectRecipe(label: string, message: string, recipe: string) {
  const got = videoAsk(message);
  if (got && got.recipe === recipe) console.log(`  ok   ${label} -> ${recipe}`);
  else {
    failures += 1;
    console.error(`  FAIL ${label} — got ${got ? got.recipe : "null"}, want ${recipe}`);
  }
}
function expectTopic(label: string, message: string, want: string) {
  const got = videoAsk(message);
  const topic = got ? got.topic.trim().toLowerCase() : "";
  if (topic === want.toLowerCase()) console.log(`  ok   ${label} -> "${got!.topic}"`);
  else {
    failures += 1;
    console.error(`  FAIL ${label} — got "${got ? got.topic : "null"}", want "${want}"`);
  }
}

console.log("starts a job — chalkboard and infographic:");
for (const m of [
  "make me an infographic",
  "Make me a chalkboard video about photosynthesis",
  "explain the water cycle on a chalkboard",
  "chalkboard video: mitosis",
  "can you make an infographic about our Q3 numbers?",
  "I want a whiteboard animation explaining compound interest",
  "make me an infographic about the water cycle",
]) expect(JSON.stringify(m), isVideoRequest(m), true);

console.log("starts a job — the other four recipes:");
expectRecipe("paper-cut", "make me a paper-cut tips video about saving water", "ai-creator-tips-paper-cut");
expectRecipe("paper-cut short", "paper cut tips on punctuality", "ai-creator-tips-paper-cut");
expectRecipe("chart race", "make a chart race of streaming subscribers", "chart-race-from-your-numbers");
expectRecipe("bar chart race", "give me a bar chart race for the top five browsers", "chart-race-from-your-numbers");
expectRecipe("picture reel", "make me a picture reel of our shop", "picture-reel");
expectRecipe("photo reel", "reel of photos from the launch, please", "picture-reel");
expectRecipe("narrated explainer", "make a narrated explainer about tides", "narrated-explainer");
expectRecipe("plain video", "make a video about how yeast works", "narrated-explainer");

console.log("the chart race is the one recipe a sentence cannot start:");
for (const m of ["make a chart race of streaming subscribers", "give me a bar chart race for the top five browsers"]) {
  const got = videoAsk(m);
  if (got && got.needsTable === true) console.log(`  ok   "${m}" -> asks for the table`);
  else {
    failures += 1;
    console.error(`  FAIL "${m}" — needsTable was ${got ? got.needsTable : "null"}`);
  }
}
for (const m of ["make me an infographic about the water cycle", "make a narrated explainer about tides"]) {
  const got = videoAsk(m);
  if (got && got.needsTable === false) console.log(`  ok   "${m}" -> starts on the topic alone`);
  else {
    failures += 1;
    console.error(`  FAIL "${m}" — needsTable was ${got ? got.needsTable : "null"}`);
  }
}

console.log("topics — the request is not the topic:");
expectTopic("infographic", "make me an infographic about the water cycle", "the water cycle");
expectTopic("chalkboard", "explain photosynthesis on a chalkboard", "photosynthesis");
expectTopic("colon", "chalkboard video: mitosis", "mitosis");
expectTopic("chart race", "make a chart race of streaming subscribers", "streaming subscribers");
expectTopic("plain video", "make a video about how yeast works", "how yeast works");
expectTopic("want", "I want an infographic about compound interest", "compound interest");

console.log("does NOT start a job:");
for (const m of [
  "how do I make a chart race in matplotlib?",
  "what is an infographic?",
  "is an infographic better than a slide?",
  "how do chalkboard animations get made?",
  "tell me how to edit a video in DaVinci",
  "make me a song about chalkboards",
  "draw me a picture of a duck",
  "make a 3D model of a chalkboard",
  "what does a video cost?",
  "",
]) expect(JSON.stringify(m), isVideoRequest(m), false);

console.log("plans, storyboards and explicit holds never start the existing video makers:");
for (const [label, message] of [
  ["written narrated-explainer plan","Make a plan for a narrated explainer about an oak forest."],
  ["infographic storyboard","Draft a storyboard for an infographic about winter."],
  ["paper-cut shot list","Create a shot list for a paper-cut video of a glowing lantern."],
  ["starting a clip but withholding the render","Make a video of a squirrel running up a tree. Do not render."],
  ["kit with a do-not-render correction","I need a plan for a narrated explainer about a green garden. Do not render any video yet."],
  ["video script","Draft a video script for an explainer about fall."],
  ["approval still pending","Write a storyboard and generate a video of a cat once I approve."],
  ["explicit negation wins","Don't render yet. Then render a video of a cat."],
  ["hold a clip with duration","Don't make me a 6-second video of a squirrel."],
  ["approval without plan","Render a video of a lamp only after I approve."],
  ["spoken plan","Could you just help me plan a video about the tides?"],
  ["a plan's subject is not a direct order","Write a storyboard for a video about a poster that says, render a video of a cat."],
  ["declined render in kit language","Don't render a narrated explainer about pangolins."],
] as const) {
  expect(label + ": direct video route stays off", isVideoRequest(message), false);
  expect(label + ": optional video tool must decline", declinesGeneratedVideo(message), true);
}
console.log("an independent render order works, including alongside a written plan:");
for (const [label, message, recipe] of [
  ["ordinary footage","Make a video of a squirrel running up a tree.","clip"],
  ["ordinary spoken explainer","Make a narrated explainer about the tides.","narrated-explainer"],
  ["subtitle exclusion isn't a hold","Make a clip of a dog. Don't render any subtitles.","clip"],
  ["storyboard visible in footage","Make a video of a storyboard blowing off a desk.","clip"],
  ["plan then real render","Write a storyboard for a fox and then render a 6-second video of a fox in snow.","clip"],
  ["real render then written plan","Generate a video of a sparrow. Also give me a rough storyboard.","clip"],
  ["make a written plan and an explainer","Create a written plan first, then make a narrated explainer about tides.","narrated-explainer"],
  ["explicitly render the planned clip","Write a storyboard for a video of a fox, then render it.","clip"],
] as const) {
  expectRecipe(label, message, recipe);
  expect(label + ": optional video tool may proceed", declinesGeneratedVideo(message), false);
}
expectTopic("the actual rendered scene comes from the affirmative clause", "Write a storyboard for a fox and then render a 6-second video of a fox in snow.", "a fox in snow");
expectTopic("an explicitly requested render of the referenced planned video keeps its scene", "Write a storyboard for a video of a fox, then render it.", "a fox");
expect("an implicit continuation still allows the established optional tool", declinesGeneratedVideo("Now one at night."), false);

console.log("");
if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log("all video-intent tests passed");
