// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";
import { AssistantReply } from "@t3tools/contracts";
import { toJsonSchemaObject } from "@t3tools/provider-core/server/textGenerationUtils";
import * as Schema from "effect/Schema";
import { assistantPrompt, isAssistantSonnet } from "@t3tools/shared/assistantRouting";
import { cases, grade } from "./cases.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string" },
    case: { type: "string" },
    samples: { type: "string", default: "3" },
    baseline: { type: "string" },
    replay: { type: "string" },
  },
});
const { out, model } = values;
const samples = Number(values.samples);
const selected = cases.filter((c) => !values.case || values.case.split(",").includes(c.id));
if (
  !out ||
  !model ||
  !isAssistantSonnet(model) ||
  !selected.length ||
  !Number.isSafeInteger(samples) ||
  samples < 1
)
  throw new Error(
    "Use --out <directory> --model <Sonnet model> [--case <ids>] [--samples <count>] [--baseline <directory>] [--replay <directory>].",
  );

type Row = {
  id: string;
  sample: number;
  model: string;
  text: string;
  pass: boolean;
  costUSD: number;
};
function load(directory: string): Row[] {
  const rows: Row[] = JSON.parse(
    NodeFS.readFileSync(NodePath.join(directory, "results.json"), "utf8"),
  );
  if (!rows.every((row) => row.model === model))
    throw new Error("Use the same model for both runs.");
  return rows;
}
const previous = values.baseline ? load(values.baseline) : [];
const replay = values.replay ? load(values.replay) : null;
const results: Row[] = [];
NodeFS.mkdirSync(out, { recursive: true });
const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "assistant-eval-"));
try {
  for (const c of selected) {
    for (let sample = 1; sample <= samples; sample++) {
      let text: string;
      let costUSD = 0;
      if (replay) {
        const row = replay.find((r) => r.id === c.id && r.sample === sample);
        if (!row) throw new Error("Missing replay row for " + c.id);
        text = row.text;
      } else {
        const raw = NodeChildProcess.execFileSync(
          "claude",
          [
            "--print",
            "--model",
            model,
            "--no-session-persistence",
            "--tools",
            "",
            "--disable-slash-commands",
            "--strict-mcp-config",
            "--setting-sources",
            "user",
            "--settings",
            JSON.stringify({ disableAllHooks: true }),
            "--output-format",
            "json",
            "--json-schema",
            JSON.stringify(toJsonSchemaObject(AssistantReply)),
            "--permission-mode",
            "dontAsk",
          ],
          {
            cwd: scratch,
            encoding: "utf8",
            input: assistantPrompt({ request: c.text, history: [], sources: [] }),
            timeout: 120000,
            stdio: ["pipe", "pipe", "pipe"],
          },
        );
        const reply = JSON.parse(raw);
        if (reply.is_error || !reply.structured_output)
          throw new Error("Claude did not return a response.");
        text = JSON.stringify(reply.structured_output);
        costUSD = Number(reply.total_cost_usd ?? 0);
      }
      results.push({
        id: c.id,
        sample,
        model,
        text,
        costUSD,
        pass: grade(c, Schema.decodeUnknownSync(AssistantReply)(JSON.parse(text))),
      });
      NodeFS.writeFileSync(NodePath.join(out, "results.json"), JSON.stringify(results, null, 2));
    }
  }
} finally {
  NodeFS.rmSync(scratch, { recursive: true, force: true });
}
const scores = selected.map(({ id }) => {
  const rows = results.filter((r) => r.id === id);
  const passed = rows.filter((r) => r.pass).length;
  const old = previous.filter((r) => r.id === id);
  return {
    id,
    passed,
    samples: rows.length,
    ok: passed > rows.length / 2,
    ...(old.length ? { baseline: old.filter((r) => r.pass).length / old.length } : {}),
  };
});
const summary = {
  model,
  replayed: !!replay,
  costUSD: results.reduce((sum, row) => sum + row.costUSD, 0),
  scores,
};
NodeFS.writeFileSync(NodePath.join(out, "summary.json"), JSON.stringify(summary, null, 2));
process.stdout.write(JSON.stringify(summary) + "\n");
if (scores.some((s) => !s.ok)) process.exitCode = 1;
