# Holder Rankings Automation

The dashboard defaults to the combined Ethereum, Polygon and Base ranking. The [Robinhood Chain](#robinhood-chain) tab has an independent snapshot, ranking, token denomination and count.

## Combined ranking

What it does
- Pages ERC-20 transfer history for the configured IXS token contracts on Ethereum, Base, and Polygon.
- Maintains a private incremental state file at `data/holder_rankings_state.json`.
- Writes the public top-holder snapshot to `public/data/holder_rankings.json`.
- Runs via GitHub Actions as the second step of the hourly `Update Dashboard Data` workflow, after the pool-volume updater, and is committed together with the pool data in a single push.
- Excludes burn/system addresses from the public ranking snapshot while keeping full balances in private state.

Why this replaces Dune
- No Dune credits.
- No expiring Dune schedules.
- Daily refresh cost scales with new transfers since the previous checkpoint instead of a full historical recomputation.

Files of interest
- `scripts/update_holder_rankings.js` - incremental RPC-based updater.
- `app/api/holderRankings/route.ts` - file-backed API route consumed by the app.
- `public/data/holder_rankings.json` - public snapshot used by the UI.
- `data/holder_rankings_state.json` - incremental private state and checkpoints (gitignored; persisted on the `refs/data-state` ref between runs, not committed to `main`).
- `data/holder_labels.json` - manual address labels and exclusion rules.
- `.github/workflows/update-dashboard-data.yml` - hourly automation that runs the pool-volume updater and then this updater, committing all refreshed artifacts in one push.

How the updater works
1. Loads the saved state from `data/holder_rankings_state.json` if present.
2. For each configured chain:
   - Resolves the token contract deployment block if no checkpoint exists yet.
   - Uses `ALCHEMY_API_KEY` for `alchemy_getAssetTransfers`.
   - Falls back to standard JSON-RPC using `ALCHEMY_API_KEY`, then `BACKUP_INFURA_API_KEY`, then `BACKUP_CHAINSTACK_BASE_RPC_URL` on Base if needed.
   - Pages transfer history with `alchemy_getAssetTransfers`, then falls back to `eth_getLogs` if the Alchemy-specific path is unavailable.
   - Checkpoints strictly by block number: it scans bounded block windows and advances `lastScannedBlock` per completed window. It never persists an Alchemy `pageKey` between runs — those are session-scoped, and replaying a stale one silently restarts pagination from the token's first block, re-applying the whole history on top of existing balances (which doubles them). A from-scratch scan (no `lastScannedBlock`) first clears that chain's balances so a rebuild can never stack on top of stale data.
   - If the Alchemy path fails mid-range, restores only the incomplete window before falling back to `eth_getLogs`. Previously completed windows remain saved and are not added again.
   - Applies balance deltas per holder in raw token units.
   - Reconciles any holder whose Transfer-event sum goes negative against the
     authoritative on-chain `balanceOf` (see "Non-standard token" below).
3. Rebuilds the combined top-500 snapshot.
4. Writes the updated state and public JSON artifacts.

Non-standard token (why balances are reconciled)
- IXS is not a vanilla ERC-20: its `balanceOf` is changed by mechanics that do
  not emit `Transfer` events (e.g. reflections/fees/migration credits). This was
  confirmed empirically — summing every `Transfer` event for a high-volume
  pass-through address (via both Alchemy asset-transfers and Etherscan, which
  agree on the event set) yields a *negative* net, which is impossible for a
  standard token, while the real `balanceOf` is positive.
- Consequence: reconstructing balances purely by summing transfers is
  approximate, and for high-volume churning addresses (market makers, routers)
  the running sum can legitimately go below zero even with a complete, correct
  event history.
- Handling: when a holder's event sum would go negative, the updater does NOT
  fail the run and does NOT silently clamp to zero. It records the address,
  continues the scan, and after the chain completes replaces each flagged
  holder's balance with its on-chain `balanceOf` at the scanned block (one
  `eth_call` per flagged address — typically a handful per run). These addresses
  hold ~nothing (they only pass volume through), so they never appear in the
  top-N ranking; reconciliation simply prevents them from breaking the run.

Label registry
- `data/holder_labels.json` is a committed registry keyed by address.
- Supported fields per address:
  - `label` - friendly display name shown in the UI
  - `category` - short tag such as `bridge`, `protocol`, `burn`, `contract`, or `system`
  - `excludeFromRanking` - if `true`, the address is removed from the public ranking snapshot
- This is the preferred place to maintain known wallet names over time.

Configuration
- Set `ALCHEMY_API_KEY` and let the script derive the three chain RPC endpoints.
- Optional:
  - `BACKUP_INFURA_API_KEY` as an Infura project key for fallback
  - `BACKUP_CHAINSTACK_BASE_RPC_URL` as the full HTTPS Chainstack Base RPC endpoint
- Optional holder updater tuning:
  - `HOLDER_RANKINGS_LIMIT` (default `600`) — rows kept in the public snapshot. The UI
    displays a top 500 (`HOLDER_DISPLAY_LIMIT` in `components/BurnStats.tsx`); the extra
    100 are intentional leeway so that when named holders (contracts/bridges/exchanges)
    are hidden, the list can still fill to a full 500 unnamed entries. Keep this
    comfortably above the display limit.
  - `HOLDER_RANKINGS_EXCLUDED_ADDRESSES` (comma-separated global exclusion list)
  - `HOLDER_RANKINGS_ETHEREUM_EXCLUDED_ADDRESSES`
  - `HOLDER_RANKINGS_BASE_EXCLUDED_ADDRESSES`
  - `HOLDER_RANKINGS_POLYGON_EXCLUDED_ADDRESSES`
  - `HOLDER_RANKINGS_ASSET_TRANSFERS_PAGE_SIZE` (default `1000`)
  - `HOLDER_RANKINGS_LOG_CHUNK` (default `20000`)
  - `HOLDER_RANKINGS_MIN_LOG_CHUNK` (default `500`; an explicit provider range
    hint may lower this floor for that run)
  - `HOLDER_RANKINGS_MAX_FALLBACK_LOG_WINDOWS` (default `2000`) â€” shared
    cross-chain budget that bounds a small-range standard-RPC fallback; saved
    state lets the next run resume if the budget is exhausted
  - `API_RATE_LIMIT_MAX_ATTEMPTS` (default `2`) â€” attempts allowed for a 429
    response path; `Retry-After` is honored before the one bounded retry
  - `HOLDER_RANKINGS_SAVE_EVERY_BATCHES` (default `10`)
- Optional token overrides:
  - `HOLDER_RANKINGS_ETHEREUM_TOKEN_ADDRESS`
  - `HOLDER_RANKINGS_BASE_TOKEN_ADDRESS`
  - `HOLDER_RANKINGS_POLYGON_TOKEN_ADDRESS`
- Optional manual bootstrap shortcuts:
  - `HOLDER_RANKINGS_ETHEREUM_START_BLOCK`
  - `HOLDER_RANKINGS_BASE_START_BLOCK`
  - `HOLDER_RANKINGS_POLYGON_START_BLOCK`

Bootstrap notes
- The first run is the expensive one because it backfills from the token deployment block to the current head.
- The script finds the deployment block automatically with `eth_getCode` binary search.
- If you already know the deployment blocks, setting the `HOLDER_RANKINGS_*_START_BLOCK` variables will shorten the bootstrap.
- Negative event-sum balances are expected for IXS and are reconciled against on-chain `balanceOf` rather than failing the run (see "Non-standard token" above). A run that logs many reconciliations is normal for high-volume addresses; only a `balanceOf reconciliation failed` warning (an RPC error) needs attention, and it self-corrects on the next run.

Running locally
1. Put `ALCHEMY_API_KEY` in `.env.local`.
2. Optionally add `BACKUP_INFURA_API_KEY` as an Infura project key.
3. Optionally add `BACKUP_CHAINSTACK_BASE_RPC_URL` with the full Base HTTPS endpoint.
4. Run:
   ```bash
   npm run update:holder-rankings
   ```
5. Confirm the outputs:
   - `public/data/holder_rankings.json`
   - `data/holder_rankings_state.json`

GitHub Actions setup
- Required secrets:
  - `GH_PAT`
- RPC secrets:
  - `ALCHEMY_API_KEY`
  - optional `BACKUP_INFURA_API_KEY`
  - optional `BACKUP_CHAINSTACK_BASE_RPC_URL`
- Optional repository variables:
  - `HOLDER_RANKINGS_LOG_CHUNK`
  - `HOLDER_RANKINGS_MIN_LOG_CHUNK`
  - `HOLDER_RANKINGS_SAVE_EVERY_BATCHES`
  - `HOLDER_RANKINGS_*_START_BLOCK`

Operational notes
- The app still reads `/api/holderRankings`; only the data source changed.
- The snapshot file is the only data served publicly.
- The state file is not served by Next.js and is not committed to `main`. It is persisted between scheduled runs on `refs/data-state` as one parentless commit and backed up as a CI artifact. The workflow retries and validates restoration, then uses a write lease tied to the restored revision. Failed access never starts a rebuild. A confirmed missing ref requires the explicit manual `bootstrap_holder_state` input on `main`; other branches cannot overwrite production holder state.
- The holder step runs even when the pool updater step in the same job failed (and vice versa) — the two datasets are independent, so one updater's failure does not leave the other's data stale. The commit step likewise pushes whatever valid progress exists.
- Vercel deployment for refreshed data is expected to come from Git integration when the workflow pushes to `main` (one push per run covering both updaters).
- State and snapshot writes use a temp-file replace flow so scheduled runs do not leave partially written JSON behind.
- On Alchemy Free, `eth_getLogs` is severely block-range limited; the Alchemy Asset Transfers path remains the preferred primary path.
- By default the public ranking excludes the zero address, `0x...dead`, and the three token contract addresses. Use the exclusion env vars above to add project-specific burn or treasury addresses.

Checkpoint integrity and reorg recovery
- See [the RPC reliability plan](rpc_stability_plan.md) for the migration, counting invariants, timeout/cooldown controls, and optional dashboard CU allocation.
- A finalized baseline stores the corresponding balances, reconciliation queue, and block hash. The newer tail is replaced from that baseline on each run, so old and replayed transfers are never stacked.
- Interrupted canonical scans retain completed windows. The pinned target must still match before their state can be promoted.
- Reported logs must match canonical block hashes. Indexed transfers are compared with the exact multiset of hash-bound token logs for each reported block before balances change. Verified Alchemy windows are capped at 20,000 blocks, including when a larger window is configured; smaller windows remain supported.
- Balance reconciliation and its individual fallback use the actual saved checkpoint hash with `requireCanonical`, including after partial progress. Verification caches last only for their scan phase. Entirely omitted blocks still depend on provider completeness; the detailed plan describes that limit and the added RPC reads.
- Existing v2 balances seed the baseline only once finality covers their saved checkpoint. This reorg migration preserves those balances and cannot retroactively prove pre-migration history. The older, separate v1 accuracy migration still performs its existing rebuild; production already uses v2.

## Robinhood Chain

The hourly workflow runs `npm run update:robinhood-holders` independently of the combined ledger. It uses `ROBINHOOD_RPC_URL` when configured and Robinhood's [public mainnet RPC](https://docs.robinhood.com/chain/add-network-to-wallet/) as fallback. The same workflow commit publishes both rankings. No credentials or chain reads are needed in the browser.

- `data/robinhood_holders.json` contains a checkpoint and raw balances for the native IXS contract on chain 4663. A refresh discovers candidates from Transfer events since the previous finalized block, including the unfinalized tail. Zeroed addresses in that tail are retained for reorg recovery. Event amounts are never added to balances.
- The updater reads every candidate's `balanceOf` in batches of up to 250 calls at a single recent block. The public RPC may prune historical state before finality. The updater verifies the chain, token precision, head age and block hash, then requires all raw balances to sum to the contract's `totalSupply`. Failure leaves the previous file and timestamp intact.
- Sequential reads are spaced 750 ms apart. A transient failure can retry the same read twice, after 3 and 6 seconds, subject to the 18-second backoff budget shared by the refresh. A longer HTTP 429 `Retry-After` delay takes precedence. If the delay exceeds the remaining budget the update stops and keeps the previous snapshot.
- The static `/api/holderRankings/robinhood` route ranks positive balances, excluding the zero address, dead address and native token contract. Ties use ascending address order. The total counts all eligible holders and the public list includes up to 600 entries to support Hide Named. The dashboard shows 500.
- To bootstrap manually, supply a JSON array of lowercase candidate addresses and a prior finalized block with `npm run update:robinhood-holders -- addresses.json <block>`. The original seed used address discovery from [Robinhood Blockscout](https://robinhoodchain.blockscout.com/token/0xdcd7face6a1d0bdd0665ea1b0842fc9ce797862b?tab=holders). The updater only accepts balances read from the token contract and reconciled to supply. Scheduled runs use the committed snapshot directly.

### Robinhood names and contract markers

`lib/robinhoodHolderLabels.ts` holds a manually reviewed list keyed by lowercase Robinhood addresses. The ranking applies it after sorting. New addresses stay unmarked until reviewed. The hourly job and page load need no extra RPC requests for labels. Search for `contract` to see marked contracts. Hide Named removes marked contracts and named wallets before filling the 500 display slots.

For a review, check [Robinhood Blockscout](https://robinhoodchain.blockscout.com/token/0xdcd7face6a1d0bdd0665ea1b0842fc9ce797862b?tab=holders) and confirm code at a common block. Exclude [EIP-7702 delegated wallets](https://eips.ethereum.org/EIPS/eip-7702) from the contract list. Check the verified implementation or creating factory for proxies. Use a null name for a contract with no reliable label. Recheck proxy implementations when updating the list. Only label wallets with designated project roles. Do not collect, store or display ENS names. Ordinary wallets remain visible with Hide Named enabled.

The [IXS migration constructor](https://robinhoodchain.blockscout.com/address/0x358201f49bb186771d79299802fea636ea1b2a27?tab=contract) identifies the native token and initial admin. The [Definitive factory implementation](https://robinhoodchain.blockscout.com/address/0x0000000049c4957e14395934c8952cb00575f9c2?tab=contract), [Arrakis module implementation](https://robinhoodchain.blockscout.com/address/0x2b0747ec0a369146debb3b42e46b511f106ad36a?tab=contract) and [SafeL2 implementation](https://robinhoodchain.blockscout.com/address/0xedd160febbd92e350d4d398fb636302fccd67c7e?tab=contract) identify the corresponding contract types. A Safe label describes the wallet software and makes no claim about its owners.
