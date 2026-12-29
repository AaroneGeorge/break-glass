// Run 9 result lines from the Playwright rows (41, 42): one JSON line per check appended to $R9_OUT, in the format
// of attack/r9/r9lib.py ({row, sub, must, result, evidence, note}). Without R9_OUT nothing is written.
import { test } from "@playwright/test";
import { appendFileSync } from "node:fs";

export function r9(row: number, sub: string, result: "PASS" | "FAIL" | "INCONCLUSIVE" | "SKIP", evidence: string, note = "", must = true) {
  const line = JSON.stringify({ row, sub, must, result, evidence, note });
  if (process.env.R9_OUT) appendFileSync(process.env.R9_OUT, line + "\n");
  console.log(`   row ${row} ${sub}: ${result}${note ? ` (${note})` : ""}`);
}

/** A test that ends in a failed assertion still leaves a FAIL line, named by the title's first word (e.g. "41a"). */
export function failLines(row: number, evidence: string) {
  test.afterEach(async ({}, info) => {
    if (info.status === info.expectedStatus) return;
    const sub = info.title.split(":")[0].replace(/\s+/g, "-");
    r9(row, sub, "FAIL", `${evidence}; trace in ${info.outputDir}`, (info.error?.message ?? info.status).replace(/\u001b\[[0-9;]*m/g, "").split("\n").filter(Boolean).slice(0, 3).join(" ").slice(0, 300));
  });
}
