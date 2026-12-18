# AI-powered workflow story — how this was built

*Bonus category: Best AI-Powered Workflow Story.*

Utility Lens was built in one session by a developer directing an AI coding agent (his own assistant, Pickle) that worked a Linux build host, with **JetBrains PyCharm 2026.3.2** on an **AI Ultimate** licence as the project IDE and static-analysis referee.

To be precise about what "AI-powered" means here: the JetBrains AI agents themselves (Junie, Claude Agent, Codex through JetBrains Air) were **not** used — Air CLI could not finish its OAuth login on a headless host, and that is reported as-is in `docs/TOOLING.md` rather than papered over. The AI that wrote code was an external agent; PyCharm was where the result was indexed and inspected. The interesting part is not "an AI wrote code". It is where the agent was trusted, where it was not, and how the IDE's own analysis was used as the referee.

## 1. Reading a 1.4 GB dataset without downloading it

The GRID starter repository is ~1.4 GB of zstd JSON with 857 VALORANT series. The first agent task was not "write the app" but "find out which event actually carries round sides and round start times". Answer: the *last* envelope with `includesFullState` — partial states are the trap, since a partial `seriesState` omits fields rather than deleting them.

A second, more useful discovery: `git` in a `--filter=blob:none --sparse` clone can materialise individual blobs on demand. Fetching only the 28 Cloud9 series plus their supplements (`git show HEAD:val/... > file`) took 34 MB instead of 1.4 GB and 2 seconds instead of an hour. That decision shaped the whole pipeline: **aggregate on demand from a local clone, never vendor the data.**

## 2. Schema first, code second

Before any app code, the agent was asked to print the shape of things rather than build: one supplement row, the event-type histogram of one match, the keys of a round segment. That is how `freezetime` turned out to be a *nested segment with a duration* (`PT44.341S`) rather than a pair of timestamps — the one fact that makes "scripted setup vs reactive" measurable. Two wrong assumptions died there, cheaply.

## 3. The pipeline, then the board

The aggregation script came next (~50 s for 48,082 casts). Only after `data/insights.json` existed did the UI get written, and the UI is deliberately dumb: it sums pre-computed slices. When a coach changes five filters, nothing recomputes — the board is a lookup.

The agent's first dashboard draft was visually competent and analytically weak: a pretty heatmap with no statement of *what it means*. The rewrite added the things a coach needs first — freezetime share, sample size flag, top-cell share, a "this is diffuse, don't pre-read it" warning — and pushed the satisfying-but-vague parts (per-cell tooltips) down.

## 4. The IDE as the referee

This is the part worth copying. After the feature work, the project was inspected with PyCharm's headless inspection engine — the same one behind *Code → Inspect Code* — and the report became the next work order:

* one **real bug** the browser test had missed: `index.html` still loaded `insights-data.js` from the old path after the payload moved to `data/` (the page would render empty);
* a Python function whose return path was incomplete;
* dead code the agent had left behind (an unused `players` map and a no-op loop);
* eight float pixel sizes and seven font stacks without a generic fallback.

All were fixed, the project was re-indexed, and the inspection was re-run. `docs/evidence/` keeps both reports. Findings the analyzer gets wrong on purpose-built HTML template strings were left alone and explained in `docs/TOOLING.md` rather than "fixed" to silence the linter — an agent that optimises for a clean report instead of a correct program is the failure mode this workflow is meant to catch.

## 5. What was deliberately not delegated

| Decision | Why it stayed human |
| --- | --- |
| Category (VAL/GC utility placement) | Judgement about which judging criterion we can actually speak to. |
| Wording of "scouting cues" | An AI happily writes "counter this" from a 29-cast slice. The cue list is labelled *heuristic* and thresholds are printed, because a coach will act on it. |
| Licence discipline | The data must never enter the repository. `.gitignore` covers `*.zst`, `*.jsonl`, `stl-hackathon-2026-grid-starter/` and database extracts; aggregates only are committed. |
| Air CLI login | The environment could not complete the `127.0.0.1:19515` OAuth callback. Reported as unauthenticated instead of implying otherwise. |

## 6. Numbers from the build

* 28 series · 66 games · 12 maps · 52,562 supplement rows → 48,082 usable casts (91.5%).
* 4,085 pre-computed heatmap slices; 830 KB of aggregate JSON; static site, no build step, no CDN, no external font.
* One Python dependency (`zstandard`, only below Python 3.14).
* PyCharm indexed 332 files and produced two inspection reports; every actionable finding was closed before submission.
* JetBrains AI Ultimate licence redeemed (2 months, no payment method) but the JetBrains AI agents were not exercised — no claim is made that they were.

## 7. What a next agent session would do

1. Zone polygons (site outlines) so the board can say "A site default" instead of "grid 15·19".
2. Multi-agent combination slices — smoke *and* flash within a 3-second window — which the current cube cannot express.
3. A "compare to opponent" mode: the same slice for two teams side by side, which is where a coach's time actually goes.
