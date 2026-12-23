import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROBINHOOD } from '../lib/robinhoodConfig';
import { isBurnStats, supplyFigures } from '../lib/supply';
import { robinhoodBurnStats } from '../lib/burnStatsService';
import { mergeSnapshotSections, recentBurnBalance } from '../scripts/update_onchain_snapshot';

const burns = robinhoodBurnStats('100000000000000000000', '2500000000000000000');
const NOW = '2026-06-12T00:00:00.000Z';
const OLD = '2026-06-11T00:00:00.000Z';

test('mergeSnapshotSections replaces sections that refreshed healthily', () => {
  const previous = {
    pools: { generatedAt: OLD, data: { pools: ['old'] } },
    burnStats: { generatedAt: OLD, data: { ethereum: 'old' } },
    vaultTvl: { generatedAt: OLD, data: { valueUsd: 1 } },
  };

  const next = mergeSnapshotSections(
    previous,
    {
      pools: { data: { pools: ['new'] }, healthy: true },
      burnStats: { data: burns, healthy: true },
      vaultTvl: { data: { valueUsd: 2 }, healthy: true },
    },
    NOW,
  );

  assert.deepEqual(next.pools, { generatedAt: NOW, data: { pools: ['new'] } });
  assert.deepEqual(next.burnStats, { generatedAt: NOW, data: burns });
  assert.deepEqual(next.vaultTvl, { generatedAt: NOW, data: { valueUsd: 2 } });
});

test('mergeSnapshotSections keeps last-known-good data for unhealthy sections', () => {
  const previous = {
    pools: { generatedAt: OLD, data: { pools: ['old'] } },
    burnStats: { generatedAt: OLD, data: { ethereum: 'old' } },
    vaultTvl: { generatedAt: OLD, data: { valueUsd: 1 } },
  };

  const next = mergeSnapshotSections(
    previous,
    {
      pools: { data: { pools: [] }, healthy: false },
      burnStats: { data: burns, healthy: true },
      vaultTvl: { data: { valueUsd: null }, healthy: false },
    },
    NOW,
  );

  assert.deepEqual(next.pools, previous.pools); // stale-but-good beats fresh-but-broken
  assert.deepEqual(next.burnStats, { generatedAt: NOW, data: burns });
  assert.deepEqual(next.vaultTvl, previous.vaultTvl);
});

test('mergeSnapshotSections omits sections with no data at all', () => {
  const next = mergeSnapshotSections(
    null,
    {
      pools: { data: { pools: [] }, healthy: false },
      burnStats: { data: {}, healthy: false },
      vaultTvl: { data: { valueUsd: null }, healthy: false },
    },
    NOW,
  );

  assert.equal(next.pools, undefined);
  assert.equal(next.burnStats, undefined);
  assert.equal(next.vaultTvl, undefined);
});

test('only the Robinhood dead balance reduces supply, exactly once', () => {
  assert.deepEqual(supplyFigures(burns), {
    total_supply: 100, total_tokens_burned: 2.5, circulating_supply: 97.5, burnedPct: 2.5,
  });
  const native = supplyFigures(robinhoodBurnStats('2500000000000000000000000000', '9994608537598970651699900'));
  assert.equal(native.total_tokens_burned + native.circulating_supply, native.total_supply);
  assert.equal(isBurnStats(robinhoodBurnStats('1', '0')), true);
  for (const invalid of [{ chainId: 1 }, { address: ROBINHOOD.token }, { token: 'wrong' },
    { totalBurned: null }, { totalBurned: '-1' }, { totalSupplyRaw: '1' }]) {
    assert.equal(isBurnStats({ ...burns, ...invalid }), false);
  }
  const failed = { data: null, healthy: false };
  const refresh = { pools: failed, burnStats: failed, vaultTvl: failed };
  const previous = (data: unknown) => ({ burnStats: { data, generatedAt: OLD } });
  assert.equal(mergeSnapshotSections(previous({ ethereum: {} }), refresh, NOW).burnStats, undefined);
  assert.deepEqual(mergeSnapshotSections(previous(burns), refresh, NOW).burnStats, previous(burns).burnStats);
});

test('reuse only fresh reconciled balances before filtering the rankings', () => {
  const snapshot = {
    chainId: 4663, token: ROBINHOOD.token, blockNumber: 20, finalizedBlock: 10,
    blockHash: '0x' + '1'.repeat(64), lastRefreshed: NOW, totalSupplyRaw: '100',
    balances: { [ROBINHOOD.deadAddress]: '25', [ROBINHOOD.token]: '75' },
  };
  const now = Date.parse(NOW);
  assert.equal(recentBurnBalance(snapshot, now), '25');
  assert.equal(recentBurnBalance(snapshot, now + 601000), null);
  assert.throws(() => recentBurnBalance({ ...snapshot, balances: {} }, now), /reconcile/);
  assert.equal(recentBurnBalance({ ...snapshot, balances: { [ROBINHOOD.token]: '100' } }, now), '0');
});
