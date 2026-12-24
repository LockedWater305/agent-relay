// node run.mjs : every picture script, a few at a time, each with its own browser. SITE, ORIGIN and OUT come from the environment.
import { spawn } from "node:child_process";
import { mkdirSync, openSync, appendFileSync } from "node:fs";
const OUT = process.env.OUT; mkdirSync(OUT, { recursive: true });
const steps = "talk,board,history,scheduled,librarytab,memorytab,expertstab,recipestab,feedback,privacy,gear,qr,addagent,look,library,orchestrate,video-book,planner,sketch";
const jobs = [
  ["survey2", `${OUT}/survey-desk`, "desk"], ["survey2", `${OUT}/survey-phone`, "phone"],
  ["insp", `${OUT}/insp`, "desk"], ["insp", `${OUT}/insp`, "phone"], ["insp", `${OUT}/insp`, "tablet"], ["insp2", `${OUT}/insp2`],
  ["changes", `${OUT}/changes`], ["books", `${OUT}/books`], ["agents", `${OUT}/agents`], ["focus", `${OUT}/focus`],
  ["tour", `${OUT}/tour-desk`, "desk", steps], ["tour", `${OUT}/tour-phone`, "phone", steps],
];
const queue = jobs.slice(); const here = import.meta.dirname;
async function worker() {
  for (let j; (j = queue.shift());) {
    const [name, dir, dev = "", ...rest] = j; mkdirSync(dir, { recursive: true }); const t0 = Date.now();
    const fd = openSync(`${OUT}/log-${name}${dev ? "-" + dev : ""}.txt`, "w");
    const code = await new Promise((done) => {
      const k = spawn("node", [`${here}/${name}.mjs`, dir, dev, ...rest].filter((x) => x !== ""), { stdio: ["ignore", fd, fd], env: process.env });
      const limit = setTimeout(() => { k.kill("SIGKILL"); done("time"); }, 15 * 60000); k.on("exit", (c) => { clearTimeout(limit); done(c); });
    });
    const line = `${name} ${dev} exit=${code} ${Math.round((Date.now() - t0) / 1000)}s`; console.log(line); appendFileSync(`${OUT}/summary.txt`, line + "\n");
  }
}
await Promise.all([1, 2, 3].map(worker)); process.exit(0);
