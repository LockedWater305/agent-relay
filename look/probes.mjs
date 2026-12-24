// node probes.mjs <shard> <shards> : the project's own browser checks on the running site, three at a time, each with its own browser.
import { spawn } from "node:child_process";
import { mkdirSync, openSync, writeSync, appendFileSync, rmSync, readFileSync, existsSync } from "node:fs";
const [shard, shards] = process.argv.slice(2).map(Number); const { SITE, ORIGIN, OUT, SHELL_BIN: shell } = process.env; const mail = SITE + "/.data/outbound-mail.jsonl";
const all = `agent-colonies agent-talk agents any-bot-orchestrate bee-face bee-home board-attach board-chat-frames board-nodes board-orchestrate board-phone-reply board-phone board-resize-360 board-tool-groups board-view board-wheel board-zoom brain browser-globe-ui c04-banner chrome-geom chrome code-monkey-strip composer-320 cr14-bar cr14b-landing cr14c-job-url cr21-inbound-check cr35a-inspector cr47-meeting-capture cr684-footer digest-switch drawer-tab feedback-panel first-agent fullscreen gear-places head-survives-hop infographic job-open library-search-gear library-search listen-resume memory-fold memory-panes mic-status mobile-width mode-colors model-paint new-conversation no-outside-close one-button one-mode one-style open-boards options-page orch-handoff page-keys page-share paint-on-board paper-confirm phone-layout pictures-3d planner-entry real-video recipes-head-1280 recipes-head-360 resizable-boxes scheduled-tab see-how-it-works side-panels sketch-phone-fs sketch-short sketch-tools sketch soft-nav square-corners studio-reaches-job talk-box video-on-the-board video-wait videobook-head wallet-honesty dbg-net dbg-view`.split(" ");
const queue = (process.env.ONLY ? process.env.ONLY.split(" ") : all.filter((n, i) => i % shards === shard)).filter((n) => existsSync(`${SITE}/scripts/probe-${n}.mjs`)); mkdirSync(OUT, { recursive: true });
async function worker(port) {
  for (let n; (n = queue.shift());) {
    const log = `${OUT}/${n}.log`, fd = openSync(log, "w"), prof = `/tmp/prof-${port}`; rmSync(prof, { recursive: true, force: true });
    const br = spawn(shell, ["--headless", "--no-sandbox", "--mute-audio", "--no-first-run", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "about:blank"], { stdio: "ignore" });
    for (let i = 0; i < 40; i++) { if (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 150)); }
    const t0 = Date.now(), shots = `${OUT}/shots-${n}`; mkdirSync(shots, { recursive: true });
    const code = await new Promise((done) => {
      const k = spawn("node", [`scripts/probe-${n}.mjs`, ...(n === "one-button" ? [] : [ORIGIN])], { cwd: SITE, stdio: ["ignore", fd, fd], env: { ...process.env, BZ_MAIL_LOG: mail, BZ_PROBE_CDP: `http://127.0.0.1:${port}`, CDP_URL: `http://127.0.0.1:${port}`, BZ_PROBE_SHOTS: shots, SHOTS: shots, BZ_SHOTS: shots, SHOTS_DIR: shots, CHROME_PATH: shell } });
      const limit = setTimeout(() => { writeSync(fd, "\nTIME LIMIT\n"); k.kill("SIGKILL"); done("time"); }, n === "one-button" ? 600000 : 200000);
      k.on("exit", (c) => { clearTimeout(limit); done(c); });
    });
    try { br.kill("SIGKILL"); } catch { /* gone */ }
    const bad = (readFileSync(log, "utf8").match(/^\s*(FAIL|not ok|✗|❌|✖).*/gm) || []).length;
    const line = `${n} exit=${code} bad=${bad} ${Math.round((Date.now() - t0) / 1000)}s`; console.log(line); appendFileSync(`${OUT}/summary.txt`, line + "\n");
  }
}
await Promise.all([9301, 9302, 9303].map(worker)); process.exit(0);
