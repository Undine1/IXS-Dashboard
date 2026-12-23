# IXS / Blockchain Dashboard

A production-ready analytics dashboard that tracks Robinhood Chain IXS token burns, Total Value Locked (TVL), and holder rankings across Ethereum, Polygon, and Base. It uses lightweight on-chain reads plus a small set of updater scripts that persist artifacts into `public/data`.

**Status:** Working prototype with multi-chain support, Alchemy-first incremental updaters, and CI automation to persist computed artifacts.

## Quick links
- App entry: [app/page.tsx](app/page.tsx)
- APIs: [app/api/pools/route.ts](app/api/pools/route.ts), [app/api/burnStats/route.ts](app/api/burnStats/route.ts), [app/api/holderRankings/route.ts](app/api/holderRankings/route.ts)
- Components: [components/BurnStats.tsx](components/BurnStats.tsx)
- Scripts: `scripts/update_pool_volume_indexer.js`, `scripts/update_holder_rankings.js`
- Data outputs (committed): `public/data/pool_volume.json`, `public/data/holder_rankings.json`, `public/data/pool_volume_checkpoint.json`, `public/data/onchain_snapshot.json`
- Debug outputs (CI artifacts only, gitignored): `public/data/pool_volume_runs.json`, `public/data/pool_volume_alert.json`
- CI workflows: `.github/workflows/update-dashboard-data.yml`, `.github/workflows/codeql.yml`

## Project overview
- Purpose: Track cumulative token burns, pool TVL (USD), and IXS holder rankings using on-chain derived data where possible.
- Approach: Use Alchemy as the primary RPC provider, with Infura and optional per-chain Chainstack RPC URL fallbacks. Scripts persist outputs so the Next.js app can serve stable snapshots.

## Tech stack
- Next.js (App Router) + TypeScript
- Tailwind CSS
- Node.js scripts for background tasks
- Direct JSON-RPC calls where possible

## Files & structure
- `app/` - Next.js routes and pages
- `app/api/` - API routes for pools, vault TVL, burn stats, and holder rankings
- `components/` - UI components used by the dashboard
- `lib/` - on-chain helpers, token/burn services, TVL config loader, and utils
- `scripts/` - updater scripts
  - `update_pool_volume_indexer.js` - incremental pool volume updater
  - `update_holder_rankings.js` - incremental holder snapshot updater
- `public/data/` - public artifacts consumed by the app
- `data/` - non-public incremental state and manual label registry for holder rankings
- `.github/workflows/` - scheduled automation

## Environment variables
Create a `.env.local` in the project root.

- `ALCHEMY_API_KEY` - primary shared RPC credential for Ethereum, Polygon, Base, and Avalanche
- `BACKUP_INFURA_API_KEY` - optional Infura project key used as fallback
- `BACKUP_CHAINSTACK_BASE_RPC_URL` - optional full HTTPS Chainstack Base RPC URL used as a third fallback for Base and by the once-daily workflow keepalive ping
- `AVALANCHE_RPC_URL` - optional full Avalanche C-Chain RPC URL used ahead of Alchemy; the official Avalanche public RPC is the final fallback
- `RPC_LIVE_READ_TOKEN` - optional server-only token required in the `x-ixs-live-rpc-token` header when using the operational `?fresh=1` or `?debug=1` live-RPC bypasses
- `MULTICALL3_ADDRESS` - optional override for the canonical Multicall3 deployment used to batch hourly snapshot reads
- `HOLDER_RANKINGS_ASSET_TRANSFERS_PAGE_SIZE` - optional page size for Alchemy transfer pagination
- `HOLDER_RANKINGS_EXCLUDED_ADDRESSES` - optional comma-separated addresses to hide from the public holder ranking
- `HOLDER_RANKINGS_LOG_CHUNK` - optional initial `eth_getLogs` block span
- `HOLDER_RANKINGS_MAX_FALLBACK_LOG_WINDOWS` - optional cross-chain cap for standard-RPC fallback windows per updater run (default `2000`)
- `API_RATE_LIMIT_MAX_ATTEMPTS` - optional maximum attempts for a single 429 response path (default `2`; other transient failures retain `API_MAX_ATTEMPTS`)
- `HOLDER_RANKINGS_MIN_LOG_CHUNK` - optional minimum block span after backoff
- `HOLDER_RANKINGS_SAVE_EVERY_BATCHES` - optional save cadence during long bootstrap runs
- `HOLDER_RANKINGS_RECONCILE_BATCH_SIZE` - optional number of flagged holder `balanceOf` reads per exact-checkpoint Multicall3 request (default `100`)
- `GH_PAT` - CI token used to push generated artifacts
- `POLYGON_USDC` - optional override of the tracked USDC token address for pool volume jobs
- `RPC_LOG_BLOCK_CHUNK_POLYGON` / `RPC_LOG_BLOCK_CHUNK_BASE` - optional initial pool-volume fallback spans (defaults `3000` / `5000`; provider errors still shrink adaptively)
- `RPC_MIN_LOG_BLOCK_CHUNK_POLYGON` / `RPC_MIN_LOG_BLOCK_CHUNK_BASE` - optional per-chain pool-volume fallback floors; `RPC_MIN_LOG_BLOCK_CHUNK` remains the shared fallback
- `RPC_ALCHEMY_TARGET_CUPS` - optional pool/holder updater pacing target (default `600`); method-weighted Alchemy pacing uses the chosen allocation while other providers retain a 100 ms per-provider gap
- `RPC_ALCHEMY_BUDGET_CUPS` - optional allocation for this dashboard after reserving account capacity for other apps; caps the requested target and faster legacy pacing overrides
- `RPC_REQUEST_TIMEOUT_MS` / `RPC_PROVIDER_COOLDOWN_MS` - updater request/body deadline (default 15 seconds) and temporary preference for healthy alternatives after exhausted transient failures (default 30 seconds)
- `RPC_RUN_BUDGET_MS` - cooperative scan deadline; CI supplies separate pool and holder budgets with time reserved for persistence
- `RPC_MIN_INTERVAL_MS` - optional legacy fixed pacing override for every pool/holder RPC provider; `0` disables pacing unless an explicit Alchemy allocation is set
- `ROBINHOOD_RPC_URL` - optional dedicated Robinhood Chain mainnet RPC. Otherwise the existing Alchemy key is used, with a bounded official public-RPC fallback.

The pool-volume, holder-ranking, and on-chain snapshot updaters auto-load `.env.local` when environment variables are not already exported.

### Robinhood Chain liquidity and migration

- Native IXS: `0xDcD7FaCE6A1d0bDD0665Ea1B0842fc9CE797862b` on chain 4663. The verified v4 pool ID and PoolManager are in `lib/robinhoodConfig.ts`; this bytes32 pool ID is not a contract address. The hourly snapshot includes this pool, a combined Ethereum row, and the six existing Base/Polygon pools.
- TVL uses Uniswap's ReservesLens over each v4 pool's full liquidity curve and its chain's Chainlink ETH/USD feed, pinned to one block. It counts liquidity principal only, excluding uncollected fees and hook custody. It never uses the singleton PoolManager's token/ETH balances or doubles one side of a concentrated-liquidity pool. Normal refresh cost is two RPC requests per added chain, with no DEX Screener API requests. Wrong-chain, stalled-head, stale-oracle and unsupported-hook responses fail closed; failed pool refreshes retain the previous snapshot with its original timestamp.
- Ethereum shows one **IXS/ETH** row combining the v2 IXS/WETH pair (`0xc09bf2b1bc8725903c509e8caeef9190857215a8`) and v4 IXS/native-ETH pool (`0xd54a5e98dc3d0a90a058d4e46b2db9e7d92dbf50598833035e1f27eac4f23a4f`). Both are read in one batch at the same block. V2 uses its own reserve-ratio valuation; v4 uses its own sqrt price. The API's `underlyingPools` is a breakdown of the combined `value`, not additional TVL. Failure of either component makes the combined value unavailable rather than publishing a partial sum.
- IXS-ETH on Robinhood Chain and the Ethereum aggregate are **TVL only**. Platform Volume retains the existing cumulative Base/Polygon series and lists only indexed pools. There is no rolling-volume fetch, display, or accumulation for IXS-ETH.
- December 21, 2026 concerns the **crypto** liquidity migration only. Legacy pools remain tracked at actual balances, including any residual third-party liquidity; historical volume is retained. IXAPE, TAU, MSTO and CKGP remain on Polygon. If the Polygon crypto pool can no longer supply an IXS price, RWA valuation uses the new IXS price multiplied by the documented 10:1 conversion and labels that price basis.
- Supply and burns on the dashboard and in `/metrics` use **native Robinhood IXS**. Supply after burns is `totalSupply()` minus the IXS balance of `0x000000000000000000000000000000000000dead`. The Combined Top 500 still covers Ethereum, Polygon and Base. The Robinhood Chain tab ranks native IXS separately, with its own address count and snapshot time. No cross-tab aggregation or migration conversion is applied. See [holder refresh details](docs/holder_rankings_automation.md#robinhood-chain).
- Sources: [IXS migration](https://robinhood.ixs.finance/), [Robinhood network](https://docs.robinhood.com/chain/add-network-to-wallet/), [Uniswap deployments](https://developers.uniswap.org/docs/protocols/v4/deployments), [ReservesLens accounting](https://github.com/Uniswap/v4-periphery/blob/main/src/interfaces/IReservesLens.sol), Chainlink feed metadata for [Robinhood Chain](https://reference-data-directory.vercel.app/feeds-robinhood-mainnet.json) and [Ethereum](https://reference-data-directory.vercel.app/feeds-mainnet.json). The unmodified chain icon comes from the [official Robinhood Chain brand assets](https://docs.robinhood.com/chain/brand-guidelines/).

## Running locally
1. Install dependencies
```bash
npm ci
```

2. Start the dev server
```bash
npm run dev
```

3. Run the pool volume updater
```bash
node ./scripts/update_pool_volume_indexer.js
```

4. Run the holder rankings updater
```bash
npm run update:holder-rankings
```

The updaters write to `public/data/`. The holder updater also writes `data/holder_rankings_state.json`.

## APIs
- `GET /api/pools` - returns pools with computed USD values, served from the hourly `public/data/onchain_snapshot.json`; falls back to live RPC reads when the snapshot is missing or older than 6 hours, or with `?fresh=1`/`?debug=1`
- `GET /api/burnStats` - returns `chainId`, `token`, `address`, `totalBurned` and `totalSupplyRaw`. Both amounts are integer strings in base units (18 decimals). The updater reuses the reconciled Robinhood holder checkpoint when it is at most ten minutes old.
- `GET /api/vaultTvl` - returns Permissionless and Permissioned IX High Yield Bond vault values from Avalanche, plus their sum; BNB routing vaults are excluded
- `GET /api/holderRankings` - returns the latest file-backed holder snapshot from `public/data/holder_rankings.json`
- `GET /api/syncStatus` - returns the newest timestamp embedded in the deployment-baked holder, pool-volume, or on-chain snapshots
- `GET /metrics` - public CORS-open aggregate (TVL, burned, supply) consumed by external sites; composed from the same snapshot-backed services, response shape is stable

## Updater behavior
- The pool volume updater uses Alchemy Asset Transfers first, falls back to JSON-RPC log scans through Infura and then optional Chainstack URLs when needed, and persists per-pool checkpoints.
- The holder rankings updater uses Alchemy Asset Transfers pagination when available, falls back to standard JSON-RPC if needed, keeps cumulative per-holder balances in `data/holder_rankings_state.json`, and writes a public top-500 snapshot. Any non-Transfer balance exceptions are kept in a durable retry queue and reconciled in Multicall3 batches at the exact saved scan block; individual exact-block reads retain the failure fallback.
- The public holder ranking excludes zero/dead/token-contract addresses by default and supports extra exclusions through env vars.
- The first holder rankings run is the expensive bootstrap. Later runs resume finalized progress and replace the recent unfinalized tail from its saved baseline.
- RPC responses and pagination must validate before a checkpoint advances. Completed windows survive provider fallback; the incomplete window is restored before replay, preventing double counting.
- A hash-verified finalized baseline protects incremental totals. The latest tail is restored and replayed each run, so recent reorgs can replace prior events without reducing displayed freshness. Existing pool totals and v2 holder balances are preserved during migration; older unhashed history cannot be retroactively verified. See the [implementation plan and counting invariants](docs/rpc_stability_plan.md).
- Reported transfer hashes are checked against canonical headers; indexed transfers are matched against hash-bound token logs before counting. Pool anchors pin token units, and holder reconciliation uses the actual checkpoint hash. These checks still rely on providers reporting complete history; the plan documents the limits and additional RPC cost.

## GitHub Actions
- `.github/workflows/update-dashboard-data.yml` is scheduled hourly at minute 23. An early freshness/attempt guard inside the existing concurrency lock skips duplicate work before dependency installation or RPC. The optional Cloudflare watchdog checks GitHub every ten minutes and dispatches this same workflow after a missed slot; it ships disabled until account/token setup. See [scheduling policy, load limits, and activation](docs/dashboard_scheduling.md).
- Each admitted refresh runs the pool-volume, holder-ranking, and on-chain snapshot updaters, then commits the served data in one push so Vercel builds it once. The Chainstack backup keepalive attempts one `eth_blockNumber` per UTC day regardless of trigger, recorded in the separate `data/scheduler_control.json`. Holder incremental state stays on `refs/data-state` (single orphan commit, no history), avoiding a ~1 MB state version every hour in `main`.
- Holder-state access failures stop the holder scan instead of triggering a rebuild. A confirmed missing ref requires the manual `bootstrap_holder_state` workflow input on `main`; state writes use a lease against the exact restored revision. Pool and on-chain snapshots can still progress independently.
- Because of the snapshot, Vercel makes no RPC calls in steady state — its RPC keys are only used by the live fallback paths.
- The deployment-baked holder-ranking, pool-volume, and sync-status API responses are prerendered and retained by Vercel's CDN for the lifetime of that immutable deployment; publishing refreshed data creates a new deployment/cache namespace. Sync status therefore reflects the served artifacts without a runtime GitHub request or rate-limit dependency.
- Live burn reads check the Robinhood chain, decimals, supply and dead balance in one Multicall3 request. Live pool reads retain per-chain batching and individual fallback.
- The config-triggered pool metadata verifier uses two dependent Multicall3 phases per involved chain (pair token addresses, then those actual tokens' decimals), reducing its healthy path from 24 to 4 physical RPC calls while retaining individual fallback for failed or malformed results.
- The two updater steps are independent: a pool-updater failure does not block the holder rankings step (and vice versa), and the commit step pushes whatever valid progress was produced so the next run resumes from checkpoints. The job still reports failure when any step failed.
- Pool/holder RPC attempt counts, per-provider/method breakdowns, pacing waits, and conservative Alchemy CU estimates are uploaded in `data/rpc_usage.json`; the keepalive, on-chain snapshot, and Vercel live fallback are explicitly outside that artifact's scope.
- `.github/workflows/codeql.yml` runs CodeQL analysis on code changes and a weekly schedule; data-only commits are excluded via `paths-ignore`.
- Production deploys are expected to come from Vercel's Git integration on pushes to `main`, not from the workflows themselves. Vercel does not honor `[skip ci]`, which is what makes data-commit deploys work.

## Data outputs
- `public/data/pool_volume.json` - per-pool cumulative totals and authoritative scan checkpoints
- `public/data/pool_volume_checkpoint.json` - derived checkpoint compatibility/monitoring mirror
- `public/data/pool_volume_runs.json` - pool updater run history (gitignored; uploaded as a CI artifact per run, not committed)
- `public/data/pool_volume_alert.json` - pool updater alert output (gitignored; CI artifact only)
- `public/data/holder_rankings.json` - top-holder snapshot served by `/api/holderRankings`
- `public/data/onchain_snapshot.json` - hourly pool-valuation and burn-balance snapshot served by `/api/pools`, `/api/burnStats`, and `/metrics`
- `data/holder_rankings_state.json` - non-public cumulative balances and per-chain checkpoints for holder rankings (gitignored; persisted between runs on the `refs/data-state` ref as a single orphan commit, plus a per-run CI artifact backup — not committed to `main`)
- `data/holder_labels.json` - manual address labels and exclusion rules for holder rankings

## Troubleshooting
- If pool updates fail, inspect `public/data/pool_volume_alert.json` and `public/data/pool_volume_runs.json` — download them from the failing run's `dashboard-data-artifacts` artifact (they are no longer committed).
- If holder updates fail, run `npm run update:holder-rankings` locally with the same RPC credentials and inspect `data/holder_rankings_state.json`.

## Additional docs
- [docs/pool_volume_automation.md](docs/pool_volume_automation.md)
- [docs/holder_rankings_automation.md](docs/holder_rankings_automation.md)
- [docs/dashboard_scheduling.md](docs/dashboard_scheduling.md)

## Repository notes
- **Git history was squashed to a single root commit on 2026-06-14.** The repo had
  accumulated thousands of hourly `data: update …` commits (each rewriting ~1 MB of
  JSON), so the past history was reset to keep clones small. This is expected — a
  shallow/short `git log` is normal. The rationale behind design decisions lives in
  this README, `docs/`, and code comments rather than in commit history.
- Hourly data updates continue to commit the served snapshots to `main`; the holder
  rankings incremental state is kept off `main` on the `refs/data-state` ref (a single
  orphan commit, no history) so per-hour state versions don't re-bloat the repo. See
  the GitHub Actions section above.
