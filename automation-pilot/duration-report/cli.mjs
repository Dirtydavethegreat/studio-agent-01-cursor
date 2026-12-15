#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { reportDurations } from "./report.mjs";

const usage =
  "Usage: node cli.mjs <runs.json>\n\nRead a JSON array of synthetic run records from a local file and print a duration report.\nThis command only reads the file; it never modifies it.\n";

function fail(message) {
  process.stderr.write(`error: ${message}\n`);
  process.exitCode = 1;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && (args[0] === "-h" || args[0] === "--help")) {
    process.stdout.write(usage);
    return;
  }
  if (args.length !== 1) {
    fail(`Expected exactly one input file path.\n${usage.trimEnd()}`);
    return;
  }

  const inputPath = args[0];
  let raw;
  try {
    raw = readFileSync(inputPath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    fail(`Cannot read input file: ${message}`);
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    fail(`Malformed JSON: ${message}`);
    return;
  }

  try {
    const report = reportDurations(parsed);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    fail(message);
  }
}

main();
