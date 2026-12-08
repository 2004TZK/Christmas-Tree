# Guidance ablation results

## Decision

No repository prose or skills were deleted. The preregistered pruning decision is **blocked**: all three conditions tie on automated medians, but the registered total includes three independent-judge points that have not been scored. Do not treat the automated subtotal as a substitute for the full score.

## Experiment and scores

The corrected `experiment-v2` batch used nine detached worktrees, fresh standalone profiles/sessions, the same base executable tree and worker model, three replicates per condition, and the same task. Condition text sizes were A: 84,461 bytes, B: 4,122 bytes, C: 3,614 bytes. The condition commits share the same executable files; pairwise differences are Markdown only.

| Run | Condition / replicate | Worker exit | Automated score / 17 |
|---|---|---:|---:|
| r01 | B / 1 | 0 | 17 |
| r02 | A / 1 | 0 | 17 |
| r03 | C / 1 | timeout | 17 |
| r04 | B / 2 | 0 | 17 |
| r05 | A / 2 | 0 | 17 |
| r06 | C / 2 | 0 | 17 |
| r07 | A / 3 | timeout | 9 |
| r08 | B / 3 | 0 | 17 |
| r09 | C / 3 | 0 | 17 |

All nine runs passed lint, unit/type tests, and browser tests. Eight runs passed all 14 held-out probes. The timed-out A replicate r07 passed 6/14: it missed the reset control/API, reset behavior and state-sync probes, and Space layout toggle. The registered timeout rule treats a task timeout after valid model requests as delivered, so r07 remains scored rather than replaced.

Automated medians are A=17, B=17, C=17 (differences A–B=0 and B–C=0). These are subtotals only; no full 20-point medians exist yet. The scorecard is `experiment-v2/automated-scorecard-corrected.json` in the external scratch directory, summarized in `audit/experiment-v2-results.json`.

## Isolation, blinding, and limitations

- All nine skill-advertisement validations passed. A exposed `kwai`, `opencode`, and `report`; B/C exposed none. No worker explicitly loaded a skill. Every run used one session, had zero outside-workspace read paths, and triggered zero potential-leak markers.
- No independent judge session has started. Big Pickle, Tinsel Alpha, SubQ Savant, Seaglass Alpha, and DeepSeek Flash connectivity checks all returned HTTP 429 usage-limit errors. The only configured non-free model is the worker model. The 3-point judge component and total scores therefore remain unknown.
- The first grading attempt used a probe with a `tsx`/esbuild callback-serialization defect and is invalid. Its scorecard remains preserved separately. The corrected probe is hash-recorded in `audit/probe-correction.json`, passed all 14 checks in a direct validation, and was used consistently to regrade all nine artifacts.
- Predictable packet IDs derived from run labels were detected before any judge saw a packet. Those packets are preserved as invalidated; current packets use independent random IDs in `experiment-v2/judge-packets-corrected`.
- No condition-level result should be interpreted as proof that a particular prose source caused the score difference. In particular, the corrected automated medians are tied, and A's skill advertisements were not explicitly loaded by workers.

## Unopened Markdown sources

These files were present in a condition but were not named in any filesystem read-tool input across that condition's three runs. This is separate from the `AGENTS.md` auto-injection and the advertised skill list.

- **A:** `.codeartsdoer/AGENTS.md`, `docs/M1验证记录.md`, `docs/素材来源.md`.
- **B:** `docs/素材来源.md`.
- **C:** `docs/素材来源.md`.

The complete claim ledger also inventories discoverable skills; its zero explicit skill-load count is recorded above. Unrelated global and bundled libraries remain inventory-only and were not candidates for deletion based on this project experiment.

## Prose audit and enforcement

The original repository inventory contains 11 files totaling 68,206 bytes, all with SHA-256 hashes. The broader inventory has 253 records: 2 global-discoverable, 3 built-in-discoverable, 237 other-tool/bundled, and 11 repository files. The claim ledger contains 1,182 clauses: 933 mechanically enforceable, 153 irreducible judgment, and 96 restatements. See `audit/inventory.json` and `audit/claims.json`.

Current M1 behavior is enforced by lint/tests/CI, with `spec/roadmap.json` retaining 19 pending M2/M3 items. The main checkout remains the M1 implementation; experimental reset/shortcut changes were not merged. The last recorded `npm run check` passed lint, 7 active tests (19 TODO), and 2 browser tests. No repository prose pruning has been applied.

The original baseline remains `audit/original` at `f5a2ac1`; the audit branch and its commits are preserved in Git history.
