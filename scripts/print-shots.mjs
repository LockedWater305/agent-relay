// Throwaway branch only: prints the probe's pictures into the log, so they can be looked at.
import { readdirSync, readFileSync } from "node:fs";
const dir = process.argv[2];
for (const f of readdirSync(dir)) console.log("SHOT " + f + "\n" + readFileSync(dir + "/" + f).toString("base64").replace(/(.{3000})/g, "$1\n") + "\nENDSHOT");
