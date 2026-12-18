# PyCharm inspection — how the two reports were produced

Tool: **PyCharm 2026.3.2** (JetBrains All Products Pack), headless inspection engine
(`bin/inspect.sh <project> -e <out> -format plain`) — the same analysis behind
*Code → Inspect Code*.

| File | When | Findings |
| --- | --- | --- |
| `pycharm-inspection-before-fixes.txt` | first pass, original layout (`web/` folder, before any cleanup) | 63 |
| `pycharm-inspection-after-fixes.txt` | second pass, after the CSS / JS cleanup (float px, trivial `if`, dead code) | 63 lines, but a different set: the float-pixel, trivial-`if` and unused-symbol findings are gone and two new actionable items appeared |

## What the second pass changed

Closed between the passes (gone from the second report):

* `Non-integer length in pixels` ×8 — font sizes normalised to integer px.
* `Redundant 'if' statement` — the filter predicate is one boolean expression.
* `Unused local symbol: players` + an unused `(player, games)` callback — dead block removed.
* The report paths themselves changed from `./web/*` to `./app.js`, `./styles.css`, which is why the
  second pass was needed at all: the project was restructured to publish from the repository root.

Found by the second pass and fixed immediately after it:

* `Cannot resolve file 'insights-data.js'` (`index.html`) — a real bug: the payload had moved to
  `data/`, so the page would have loaded empty. Fixed to `data/insights-data.js`; the live site now
  renders aggregates, and `curl -I https://forlig85.github.io/cloud9-utility-lens/data/insights-data.js`
  returns 200.
* `Missing return statement on some paths` (`scripts/build_insights.py`) — the CSV loader returned
  inside its `with` block; it now returns after it. Verified by `ast.parse` and by re-running the
  pipeline (`--teams Cloud9 --limit 3` → 3 series, 5,616 casts, exit 0).

A third confirmation pass was attempted but the JetBrains JVM was killed by the build host's memory
limit (a 4 GB container with a 2 GB data-segment cap; `exit 137`, and `os::commit_memory ... Not
enough space` earlier). The two post-second-pass fixes above were therefore confirmed by the parser,
the pipeline run and the deployed page rather than by a third IDE report — stated here instead of
quietly presenting the second report as if it already showed them.

## Deliberately left alone

* `Selector matches unknown element width`, `Unknown pseudo selector 'EXTERNAL_FRAGMENT'` — HTML
  template strings passed to `innerHTML`, parsed by the CSS inspector as selectors.
* `Unresolved variable UTILITY_LENS_DATA` / `games` / `casts` / `picks` — the data arrives from
  `data/insights-data.js` as a global, and the rest are object-literal keys in plain (non-module)
  scripts.
* Grazie style and grammar suggestions on prose (`README.md`, `AI_SHOWCASE.md`, and — recursively —
  on the report files themselves).
