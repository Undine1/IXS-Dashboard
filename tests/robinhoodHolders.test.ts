import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROBINHOOD } from '../lib/robinhoodConfig';
import { robinhoodRankings, type RobinhoodHolderSnapshot } from '../lib/robinhoodHolders';
import { collectRobinhoodHolders } from '../scripts/update_robinhood_holders';
import type { Multicall3Call } from '../lib/multicall3';

const address = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const a = address(1);
const b = address(2);
const hash = `0x${'d'.repeat(64)}`;
const timestamp = Math.floor(Date.now() / 1000);
const one = 10n ** 18n;
function snapshot(raw: Record<string, bigint>): RobinhoodHolderSnapshot {
  return {
    chainId: 4663, token: ROBINHOOD.token, blockNumber: 120, blockHash: hash, finalizedBlock: 110,
    totalSupplyRaw: String(Object.values(raw).reduce((sum, amount) => sum + amount, 0n)),
    balances: Object.fromEntries(Object.entries(raw).map(([key, amount]) => [key, String(amount)])),
    lastRefreshed: new Date(timestamp * 1000).toISOString(),
  };
}

test('native ranks use raw units, deterministic ties and only Robinhood labels and exclusions', () => {
  const migration = '0x85001cc4867c5e1c22da4b79bb8852b9e2a06da0';
  const result = robinhoodRankings(snapshot({
    [a]: one, [b]: one + 1n, [migration]: one, [ROBINHOOD.poolManager]: 2n * one,
    [ROBINHOOD.token]: 3n * one, [address(0)]: 4n * one, [address(0xdead)]: 5n * one,
  }));
  assert.equal(result.totalRowCount, 4);
  assert.deepEqual(result.rows.map((row) => [row.holder, row.totalIxs, row.rank, row.label]), [
    [ROBINHOOD.poolManager, '2.00', 1, 'Uniswap V4'],
    [b, '1.00', 2, null], [a, '1.00', 3, null], [migration, '1.00', 4, null],
  ]);
  assert.ok(result.rows.every((row) => row.chainsHolding === 1));
});

test('the total includes eligible holders beyond the published ranking', () => {
  const balances = Object.fromEntries(Array.from({ length: 701 }, (_, i) => [address(i + 1), one]));
  const result = robinhoodRankings(snapshot(balances));
  assert.equal(result.totalRowCount, 701);
  assert.equal(result.rows.length, 600);
  assert.equal(result.rows[499].holder, address(500));
});

const transfer = {
  address: ROBINHOOD.token, blockNumber: '0x77', removed: false,
  topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    ...[a, b].map((holder) => `0x${holder.slice(2).padStart(64, '0')}`)],
};
const reader = {
  async block(tag: string) { return { number: tag === 'finalized' ? 110 : 120, timestamp, hash }; },
  async logs() { return [transfer, transfer]; },
  async read(calls: Multicall3Call[], tag: string) {
    assert.equal(tag, '0x78');
    assert.deepEqual(calls.slice(3).map((call) => `0x${call.callData.slice(-40)}`), [a, b]);
    return [4663n, 18n, one, 0n, one];
  },
};

test('replayed transfers only discover holders and a reverted exit can recover', async () => {
  const initial = await collectRobinhoodHolders([a], 100, reader);
  assert.deepEqual(initial.balances, { [b]: String(one) });
  assert.deepEqual(initial.pendingAddresses, [a]);
  const afterReorg = await collectRobinhoodHolders(
    [...Object.keys(initial.balances), ...initial.pendingAddresses!], initial.finalizedBlock, {
      ...reader,
      async logs() { return []; },
      async read(calls, tag) {
        await reader.read(calls, tag);
        return [4663n, 18n, one, one, 0n];
      },
    },
  );
  assert.deepEqual(afterReorg.balances, { [a]: String(one) });
  assert.deepEqual(afterReorg.pendingAddresses, []);
});

test('partial coverage, wrong chain, stale data and changing block hashes cannot publish', async () => {
  await assert.rejects(collectRobinhoodHolders([a], 100, {
    ...reader, async read() { return [4663n, 18n, one, 0n, one - 1n]; },
  }), /reconcile/);
  await assert.rejects(collectRobinhoodHolders([a], 100, {
    ...reader, async read() { return [1n, 18n, one, 0n, one]; },
  }), /chain/);
  await assert.rejects(collectRobinhoodHolders([a], 100, {
    ...reader, async block(tag) { return { ...await reader.block(tag), timestamp: timestamp - 3600 }; },
  }), /Stale/);
  await assert.rejects(collectRobinhoodHolders([a], 100, {
    ...reader, async block(tag) { return { ...await reader.block(tag), hash: tag.startsWith('0x') ? 'changed' : hash }; },
  }), /block changed/);
});
