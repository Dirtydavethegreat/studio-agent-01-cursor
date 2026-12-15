#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { summarizeOrders } from "./summarize.mjs";

const usage =
  "Usage: node cli.mjs <orders.json>\n\nRead a JSON array of synthetic work orders from a local file and print status counts.\nThis command only reads the file; it never modifies it.\n";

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
    fail(`Cannot read input file: ${error.message}`);
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    fail(`Malformed JSON: ${error.message}`);
    return;
  }

  try {
    const summary = summarizeOrders(parsed);
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (error) {
    fail(error.message);
  }
}

main();
