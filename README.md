# Launch Radar — a token launch radar for make.fun's token-radar-01 bounty

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/dropsmetaio-debug/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/dropsmetaio-debug/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar reads the sealed DefiLlama snapshot shipped with the bounty, finds the
protocols that record no token yet, prices what a token launch would be worth for each
one, and hands a reader a dashboard: a ranked board, a detail view per protocol with the
model's arithmetic shown, and a concrete farm plan for every row.

## The model

Implied value is a comparables model, built only from the snapshot's own figures:

1. **Comparables.** Every protocol that already records a token contributes its
   market-cap / TVL ratio. Each DefiLlama category is priced at the median ratio of its
   own traded names, shrunk toward the global median when the category is thin (three
   phantom global observations), and clamped to 0.05x–3.00x.
2. **Adjustments.** `implied = TVL x category multiple x momentum x track record x reach`:
   - *Momentum* damps the 7-day TVL change into a 0.60–1.80 factor (halved toward neutral
     below $10M TVL, where one deposit can double a small protocol in a week);
   - *Track record* pays up to +20% for four years of running with no token recorded,
     from `listed_at` to the snapshot date;
   - *Reach* pays for chain breadth plus a small anchor-chain bonus.
3. **Confidence (0–100)** counts the evidence behind each value: comparables depth,
   whether growth and a listing date are reported, and size. A separate **radar score**
   blends value, momentum, confidence and track record as a farming-priority hint; ranks
   never follow it — rank is by implied value alone.

The board covers the snapshot's whole 40-protocol watchlist, then keeps scanning below
the $50M floor: 138 more rankable pre-token protocols, 178 rows in all. Wrapped, staked,
bridged and versioned products of protocols that already trade are set aside, exactly as
the watchlist's own rule sets them aside. Protocols that already record a token are never
ranked; the 24 largest are shown in the dashboard at the market's own values, as the
comparables the model is built from.

## Farm plans

Each row carries a six-step plan assembled from the protocol's own record: its category
picks the playbook (lending, DEX, curator vaults, RWA, derivatives, new chain, staking,
stablecoin, payments, prediction, insurance), its chains pick the wallet and gas language,
its TVL picks the position size, and its age picks the holding window. Every step states
what it costs and how long it takes, and why the activity would count if a points program
or allocation ever reads the wallet's history.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to>/snapshot.json
```

Node 22.18 or later, standard library only, no network. The program writes
`out/board.json` (the ranked board), `out/data.js` (the dashboard's dataset, from the same
scoring pass), `out/dashboard/` and `out/screenshots/` (copied from this repository), and
`out/dossier.json` (built with the vendored `vendor/makefun-board.ts`, byte-identical to
the kit's library). It runs deterministically: two runs write the same bytes. Open
`out/dashboard/index.html` in a browser to use the radar — search, filter by category or
chain, sort, and click any row for its detail view and farm plan. Deep links work too:
`#p=<slug>` opens a protocol, `#cat=<category>` and `#chain=<chain>` filter the board.

## Layout

- `main.ts` — the entrypoint: snapshot in, board + dashboard + dossier out.
- `lib/model.ts` — the comparables model, the farm-plan generator, and the gate check.
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored unchanged.
- `dashboard/` — the static page (`index.html`, `app.css`, `app.js`); no network at render.
- `screenshots/` — the board, a detail view, and a filtered view, as handed in.

## License

MIT — see `LICENSE`. Entered on [make.fun](https://make.fun/bounty/token-radar-01) in the
"Build the best token launch radar" bounty.
