# Mobile assistant routing

Run this from `evals/` with a signed-in Claude Code CLI. This uses the mobile
Auto prompt and the server’s Chat instructions. Only synthetic prompts go to
Claude. Tools, hooks, project configuration and session persistence are disabled.

```sh
pnpm assistant-routing --out runs/assistant --model haiku --case indirect --samples 1
```

Each sample consumes Claude usage. The full run sends three samples for each of
nine cases. Start with one. Inspect `results.json` for answer quality and
`summary.json` for majority scores and the cost reported by Claude Code.
Use `--baseline runs/earlier` with the same model to compare scores. Supply
`--replay runs/earlier` to regrade stored responses without a model call.
Use a separate output directory for each run.
