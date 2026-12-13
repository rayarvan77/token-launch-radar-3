# token-launch-radar-3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/rayarvan77/token-launch-radar-3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/rayarvan77/token-launch-radar-3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Radar-3 ranks pre-token protocols by an implied value that is **fitted, not
asserted**. The sealed snapshot already records market caps for the protocols
whose token trades; those live rows are a labelled training set. The model
fits log10(market cap) on log10(TVL), clipped 7-day growth, log age and chain
count by ridge regression, proves itself on a held-out slice against the house
starter formula, then applies the refit function to every pre-token protocol.

## What is different from a fixed-multiple board

- **Fitted value model** — weights come from the snapshot's own live rows at
  run time, so the board prices a pre-token protocol the way the market prices
  its live peers, not at a hand-picked 0.25× TVL.
- **Held-out validation, shown on the page** — a deterministic quarter of the
  live rows is never trained on; the dashboard prints the fitted model's
  median absolute log10 error next to the starter formula's, so the reader can
  see whether the fit earned its place.
- **Honest clamps** — implied multiples are held inside 0.02×–3× TVL, because
  a fitted line extrapolated to tiny TVL would otherwise claim the absurd.
- **Differentiated farm plans** — steps vary by category (supply-and-borrow
  for lending, vault deposits for curators, liquidity for DEXs), by capital
  tier from the implied value, and by review cadence from growth and age.
  Every step names a cost and a duration.
- **Live peers kept apart** — protocols that already trade are shown with the
  market's own multiples in their own panel, never mixed into the ranking.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22.18 or later, standard library only. The program writes `board.json`,
`data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output
directory and prints the held-out validation result.

## Layout

- `main.ts` — entrypoint: snapshot in, gate files out, dossier last.
- `lib/model.ts` — ridge fit, held-out validation, board, farm plans.
- `dashboard/` — static page (search, category/scope filters, sorting,
  detail drawer with the farm plan, validation and live-peer panels).
- `vendor/makefun-board.ts` — the kit's dossier library, vendored unchanged.
- `screenshots/` — board, detail and filtered views at 1440×900.

---

<sub>Entered on [make.fun](https://make.fun/?ref=kkgmy690&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
