# Tooling — which JetBrains tools were used, and what each did

Every claim below is from a command run while building this project. Screenshots and logs are in `docs/evidence/`.

## 1. JetBrains All Products Pack — PyCharm 2026.3.2

**Licence.** The hackathon's All Products Pack code was redeemed on the JetBrains Account used for the build (`account.jetbrains.com` → *All Products Pack*, licence ID `DNYR634231`, complimentary until 2027-02-18, no payment method attached). The AI Ultimate code was redeemed on top of it (licence ID `90GDAGIP3L`, same end date) as the rules require an IDE licence first.

**Download.** `https://download.jetbrains.com/python/pycharm-2026.3.2.tar.gz` (Linux, 1.49 GB), extracted to the build host.

**Project opened and indexed by the IDE, not by hand.**

```
$ bin/remote-dev-server.sh warmup /workspace/.../utility-lens
IDE Warm-up finished.
 - Elapsed time: 19 s 579 ms
 - Number of indexed files: 326
```

The `.idea/` directory in this repository is what that run produced — modules, inspection profile and project settings — not a hand-written stub. (It was regenerated once more after the final file layout, which indexed 332 files.)

**Code inspection (headless, the same engine as *Code → Inspect Code*).**

```
$ bin/inspect.sh <project> -e docs/evidence/pycharm-inspection-*.txt -format plain
```

The first pass produced 63 findings across three files. The ones that mattered and were fixed:

| Finding | Where | Fix |
| --- | --- | --- |
| `function load_series_index: Missing return statement on some paths` | `scripts/build_insights.py` | return the rows after the `with` block |
| `if statement can be simplified` | `app.js` (filter predicate) | rewritten as one boolean expression |
| `Unused local symbol: players` and an unused `(player, games)` callback | `app.js` | dead block removed |
| `Float px values may render differently` ×8 | `styles.css` | font sizes normalised to integer px |
| `Font property font-family does not have generic default` ×7 | `styles.css` | `var(--mono, ui-monospace, monospace)` fallback |
| `Cannot resolve file 'insights-data.js'` | `index.html` | caught a real bug: the payload had moved to `data/` and the script tag still pointed at the old path — the page would have loaded empty |

The first pass is `docs/evidence/pycharm-inspection-before-fixes.txt` (original `web/` layout).
A second pass (`...-after-fixes.txt`) was run after the CSS/JS cleanup: the float-pixel, trivial-`if`
and unused-symbol findings are gone from it, and it surfaced the two items above, which were fixed
right after. A third confirming pass could not run — the build host killed the JVM on memory
(a 4 GB container with a 2 GB data-segment cap). Those two fixes are instead verified by `ast.parse`,
a pipeline rerun (`--teams Cloud9 --limit 3` → 3 series, 5,616 casts, exit 0) and the deployed page
loading its data. `docs/evidence/README.md` has the detail.

Findings that were deliberately **not** changed (documented rather than "fixed"):

* `Selector matches unknown element width` / `Unknown pseudo selector 'EXTERNAL_FRAGMENT'` — the inspector parses HTML template strings inside `innerHTML` assignments as CSS selectors; those strings are markup, not stylesheets.
* `Unresolved variable UTILITY_LENS_DATA` / `games` / `casts` — `UTILITY_LENS_DATA` arrives from `data/insights-data.js` and the rest are object-literal keys; the file is a plain script, not a module, so the analyzer cannot see the global.
* Grazie style/grammar suggestions on prose in `README.md`.

## 2. JetBrains AI Ultimate (AI coding agents)

AI Ultimate (35 AI credits/month, includes Junie, Claude Agent, Codex and Gemini through JetBrains Air) is active on the same account — redeemed after the All Products Pack code, as the rules require an IDE licence first.

**Not used in this build, and not claimed:** the JetBrains AI agents. Air CLI could not complete its login here (see below), so Junie / Claude Agent / Codex were unavailable in this environment. The AI that wrote the code was an external assistant agent working the build host; what it did, and where it was overruled, is in `AI_SHOWCASE.md`.

## 3. JetBrains Air CLI

```
$ air --version
air 3.2.0 (commit: 5f7ac758088344773cb2d246d7a90d1002f9ff31, built: 2026-12-11T14:37:42Z)

$ air status
⠶ Auth       not connected
⠶ Proxy      stopped
⣿ Version    3.2.0
⣿ Update     up to date
⠶ Junie               not installed
⠶ Claude Agent        not installed
...
```

Air CLI installed from the official installer (`curl -fsSL https://download.jetbrains.com/air-cli/stable/install.sh | bash`) and runs on the Linux build host, but **it is not authenticated in this build environment, and this submission does not claim otherwise.** `air login` completes through an OAuth redirect to `http://127.0.0.1:19515/callback`, which requires the browser and the CLI to be on the same machine; in this containerised build host the browser is on a different machine, so the callback never reaches the CLI. The supported path for that situation is `air login export` on a machine that is logged in, then `air login import` here — that needs a session from the author's own workstation and was left for him rather than fabricating a login.

Consequence: the JetBrains tool evidence for this submission is the **IDE** (PyCharm with a real project index and real inspection reports), which the rules accept as a qualifying tool ("JetBrains IDE… or AI Coding Agent Junie"). Air CLI is documented as installed-and-verified only.

## 4. Reproducing the tooling evidence

```bash
# after downloading and extracting PyCharm
IDE=~/pycharm-2026.3.2
REMOTE_DEV_NON_INTERACTIVE=1 REMOTE_DEV_TRUST_PROJECTS=1 \
  $IDE/bin/remote-dev-server.sh warmup "$PWD"          # creates .idea, indexes files
$IDE/bin/inspect.sh "$PWD" -e /tmp/inspect.txt -format plain
```

On a machine with less than ~2 GB of address space, the inspection JVM needs a smaller heap (`PYCHARM_VM_OPTIONS` pointing at a file with `-Xmx700m`); that is what was used here.
