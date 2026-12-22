import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROBINHOOD } from '../lib/robinhoodConfig';
import { robinhoodRankings, type RobinhoodHolderSnapshot } from '../lib/robinhoodHolders';
import { collectRobinhoodHolders, createHolderRpcPacer } from '../scripts/update_robinhood_holders';
import { rpcCall } from '../lib/rpc';
import type { Multicall3Call } from '../lib/multicall3';

const address = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const a = address(1);
const b = address(2);
const hash = `0x${'d'.repeat(64)}`;
const timestamp = Math.floor(Date.now() / 1000);
const one = 10n ** 18n;

test('Robinhood throttling respects Retry-After and retries only the pinned request', async (t) => {
  const waits: number[] = [];
  const pace = createHolderRpcPacer(async (ms) => { waits.push(ms); });
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    requests.push(String(init.body));
    if (requests.length === 2) return new Response(null, { status: 429, headers: { 'Retry-After': '5' } });
    if (requests.length === 3) return Response.json({ error: { message: 'Too many requests' } });
    return Response.json({ result: '0x78' });
  });
  const request = (tag: string) => pace(() => rpcCall(['https://rpc.invalid'], {
    method: 'eth_getBlockByNumber', params: [tag, false],
  }, 0));
  await request('finalized');
  assert.equal(await request('0x78'), '0x78');
  assert.deepEqual(waits, [750, 5000, 6000]);
  assert.equal(requests.length, 4);
  assert.deepEqual(requests.slice(1), Array(3).fill(requests[1]));
  assert.notEqual(requests[0], requests[1]);
});

test('Robinhood backoff is bounded across requests and permanent errors fail immediately', async () => {
  const waits: number[] = [];
  const pace = createHolderRpcPacer(async (ms) => { waits.push(ms); });
  await assert.rejects(pace(async () => { throw new Error('Invalid RPC result'); }), /Invalid/);
  assert.deepEqual(waits, []);
  const throttled = async () => { throw new Error('HTTP 429'); };
  await assert.rejects(pace(throttled), /429/);
  await assert.rejects(pace(throttled), /429/);
  await assert.rejects(pace(throttled), /429/);
  assert.deepEqual(waits, [750, 3000, 6000, 750, 3000, 6000, 750]);
  const another = createHolderRpcPacer(async () => { assert.fail('must not retry before Retry-After'); });
  await assert.rejects(another(async () => {
    throw Object.assign(new Error('HTTP 429'), { retryAfter: '120' });
  }), /429/);
});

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

test('Robinhood names and contract markers follow addresses without affecting rank, count or amount', () => {
  const migration = '0x358201f49bb186771d79299802fea636ea1b2a27';
  const unlabeledContract = '0x0e867974275cd31c25015c2753c9d75f9f355379';
  const delegated = '0x877bb16f265e7d2771a217da50f94cd5d2aca46e';
  const namedWallet = '0xd28909f3fcf18d6e9e0feb934d2ecdb312570edc';
  const balances = {
    [a]: 6n * one, [delegated]: 5n * one, [namedWallet]: 4n * one,
    [unlabeledContract]: 3n * one, [ROBINHOOD.poolManager]: 2n * one, [migration]: one,
  };
  const result = robinhoodRankings(snapshot(balances));
  assert.equal(result.totalRowCount, 6);
  assert.deepEqual(result.rows.map(({ rank, totalIxs, isContract, label }) => [rank, totalIxs, isContract, label]), [
    [1, '6.00', false, null], [2, '5.00', false, null], [3, '4.00', false, 'Development Funds 1'],
    [4, '3.00', true, null], [5, '2.00', true, 'Uniswap V4'], [6, '1.00', true, 'IXS Migration'],
  ]);
  const moved = robinhoodRankings(snapshot({ ...balances, [migration]: 7n * one }));
  assert.equal(moved.rows[0].label, 'IXS Migration');
  assert.equal(moved.rows[0].isContract, true);
  assert.equal(moved.rows[1].label, null);
});

test('ordinary Robinhood holders remain unmarked alongside project wallets and contracts', () => {
  const holder = '0x11f81bf5ad3f7e373adcacfc59940b1eb4e6f3da';
  const admin = '0x6b27cf95414bd327395c87f302e85d6361799208';
  const { rows } = robinhoodRankings(snapshot({
    [holder]: 3n * one, [admin]: 2n * one, [ROBINHOOD.poolManager]: one,
  }));
  assert.equal(rows[0].label, null);
  assert.equal(rows[0].isContract, false);
  assert.equal(rows[1].label, 'Initial Migration Admin');
  assert.equal(rows[2].isContract, true);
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
