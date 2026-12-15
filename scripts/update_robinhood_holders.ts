import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROBINHOOD } from '../lib/robinhoodConfig';
import { robinhoodRankings, type RobinhoodHolderSnapshot } from '../lib/robinhoodHolders';
import { executeMulticall3WithRpcUrls, type Multicall3Call } from '../lib/multicall3';
import { isTransientErrorMessage, rpcCall, sleep } from '../lib/rpc';

const OUTPUT = path.join(__dirname, '../data/robinhood_holders.json');
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ZERO = `0x${'0'.repeat(40)}`;
const BATCH_SIZE = 250;
const LOG_WINDOW = 50_000;
const hex = (n: number) => `0x${n.toString(16)}`;

function quantity(input: unknown) {
  if (typeof input !== 'string' || !/^0x[0-9a-f]+$/i.test(input) || !Number.isSafeInteger(Number(input))) {
    throw new Error('Invalid Robinhood block quantity');
  }
  return Number(input);
}

// The public endpoint can throttle a burst from a fast CI runner. Space out
// the sequential reads and share a bounded retry allowance across the whole
// refresh. Retry only the failed read, with the original block and arguments.
export function createHolderRpcPacer(wait = sleep) {
  let first = true;
  let remainingBackoff = 18_000;
  return async function paced<T>(read: () => Promise<T>): Promise<T> {
    if (!first) await wait(750);
    first = false;
    for (let attempt = 0; ; attempt++) {
      try {
        return await read();
      } catch (error) {
        if (attempt >= 2 || !(error instanceof Error) ||
            !(isTransientErrorMessage(error.message) || /too many requests/i.test(error.message))) throw error;
        const header = 'retryAfter' in error && typeof error.retryAfter === 'string' ? error.retryAfter.trim() : '';
        const requested = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
        const delay = Math.max(3000 * 2 ** attempt, requested || 0);
        if (delay > remainingBackoff) throw error;
        remainingBackoff -= delay;
        await wait(delay);
      }
    }
  };
}

function createReader() {
  // Keep the large L2 log ranges off the legacy Alchemy transfer indexer.
  const urls = [...new Set([process.env.ROBINHOOD_RPC_URL?.trim() || '', ROBINHOOD.publicRpc].filter(Boolean))];
  const pace = createHolderRpcPacer();
  // Disable the transport's fast retries here so they never stack with CI retries.
  const request = (method: string, params: unknown[]) =>
    pace(() => rpcCall<unknown>(urls, { jsonrpc: '2.0', id: 1, method, params }, 0));
  return {
    async block(tag: string) {
      const block = await request('eth_getBlockByNumber', [tag, false]) as Record<string, unknown>;
      if (typeof block?.hash !== 'string' || !/^0x[0-9a-f]{64}$/.test(block.hash)) {
        throw new Error('Invalid Robinhood block hash');
      }
      return { number: quantity(block.number), timestamp: quantity(block.timestamp), hash: block.hash };
    },
    logs: (from: number, to: number) => request('eth_getLogs', [{
      address: ROBINHOOD.token, topics: [TRANSFER], fromBlock: hex(from), toBlock: hex(to),
    }]),
    async read(calls: Multicall3Call[], tag: string) {
      const results = await pace(() => executeMulticall3WithRpcUrls(urls, calls, tag, 0));
      return results.map(({ success, returnData }) => {
        if (!success || !/^0x[0-9a-f]{64}$/i.test(returnData)) throw new Error('Invalid IXS multicall result');
        return BigInt(returnData);
      });
    },
  };
}

export async function collectRobinhoodHolders(
  known: string[], previousBlock: number, reader = createReader(),
): Promise<RobinhoodHolderSnapshot> {
  const candidates = new Set(known);
  const pending = new Set<string>();
  if (!Number.isSafeInteger(previousBlock) || previousBlock < 1 || !known.length ||
      known.some((address) => !/^0x[0-9a-f]{40}$/.test(address))) {
    throw new Error('Invalid Robinhood holder seed');
  }
  // The public node prunes historical balances before L2 finality. Pin current
  // balanceOf reads to an exact head and recheck its hash before publication.
  // Only finalize address discovery, so the next run always replays the tail.
  const finalized = await reader.block('finalized');
  const head = await reader.block('latest');
  const age = Date.now() / 1000 - head.timestamp;
  if (age < -60 || age > 600 || head.number <= previousBlock ||
      finalized.number < previousBlock || finalized.number > head.number) {
    throw new Error('Stale or inconsistent Robinhood blocks');
  }
  // Transfers discover addresses only. Replayed/overlapping events can never
  // add to a balance. Re-read all candidates at one block to catch non-event changes.
  for (let from = previousBlock + 1; from <= head.number; from += LOG_WINDOW) {
    const to = Math.min(head.number, from + LOG_WINDOW - 1);
    const logs = await reader.logs(from, to);
    if (!Array.isArray(logs)) throw new Error('Invalid Robinhood transfer response');
    for (const log of logs) {
      const block = quantity(log?.blockNumber);
      if (log.removed || block < from || block > to || log.address?.toLowerCase() !== ROBINHOOD.token ||
          !Array.isArray(log.topics) || log.topics.length !== 3 || log.topics[0] !== TRANSFER) {
        throw new Error('Unexpected Robinhood IXS event');
      }
      for (const topic of log.topics.slice(1)) {
        if (!/^0x0{24}[0-9a-f]{40}$/i.test(topic)) throw new Error('Invalid IXS transfer address');
        const address = `0x${topic.slice(-40).toLowerCase()}`;
        candidates.add(address);
        if (block > finalized.number) pending.add(address);
      }
    }
  }
  candidates.delete(ZERO);
  const addresses = [...candidates].sort();
  const calls = [
    { target: '0xca11bde05977b3631167028862be2a173976ca11', callData: '0x3408e470' }, // getChainId()
    { target: ROBINHOOD.token, callData: '0x313ce567' }, // decimals()
    { target: ROBINHOOD.token, callData: '0x18160ddd' }, // totalSupply()
    ...addresses.map((address) => ({
      target: ROBINHOOD.token, callData: `0x70a08231${address.slice(2).padStart(64, '0')}`,
    })),
  ];
  const tag = hex(head.number);
  const results: bigint[] = [];
  for (let start = 0; start < calls.length; start += BATCH_SIZE) {
    results.push(...await reader.read(calls.slice(start, start + BATCH_SIZE), tag));
  }
  const [chainId, decimals, supply, ...amounts] = results;
  if (chainId !== BigInt(ROBINHOOD.chainId) || decimals !== BigInt(18) || amounts.length !== addresses.length) {
    throw new Error('Unexpected Robinhood chain, token precision or result count');
  }
  const balances: Record<string, string> = {};
  addresses.forEach((address, i) => {
    if (amounts[i] > BigInt(0)) balances[address] = amounts[i].toString();
  });
  const confirmed = await reader.block(tag);
  if (confirmed.number !== head.number || confirmed.hash !== head.hash) throw new Error('Robinhood block changed');
  const snapshot = {
    chainId: ROBINHOOD.chainId, token: ROBINHOOD.token,
    blockNumber: head.number, blockHash: head.hash, finalizedBlock: finalized.number,
    lastRefreshed: new Date(head.timestamp * 1000).toISOString(),
    totalSupplyRaw: supply.toString(), balances,
    pendingAddresses: addresses.filter((address) => pending.has(address) && !balances[address]),
  };
  robinhoodRankings(snapshot); // Reject incomplete coverage before replacing the last good file.
  return snapshot;
}

async function main() {
  const [, , seedPath, startBlock] = process.argv;
  let candidates: string[];
  let previousBlock: number;
  if (seedPath) {
    // Explicit, local bootstrap from a list of addresses. Never import balances.
    candidates = JSON.parse(await readFile(seedPath, 'utf8'));
    previousBlock = Number(startBlock);
  } else {
    const previous: RobinhoodHolderSnapshot = JSON.parse(await readFile(OUTPUT, 'utf8'));
    robinhoodRankings(previous);
    candidates = [...Object.keys(previous.balances), ...previous.pendingAddresses ?? []];
    previousBlock = previous.finalizedBlock;
  }
  const snapshot = await collectRobinhoodHolders(candidates, previousBlock);
  await writeFile(`${OUTPUT}.tmp`, `${JSON.stringify(snapshot, null, 2)}\n`);
  await rename(`${OUTPUT}.tmp`, OUTPUT);
  console.log(`[robinhood-holders] Saved block ${snapshot.blockNumber}, ${Object.keys(snapshot.balances).length} balances`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error('[robinhood-holders] Keeping previous snapshot:', error.message);
    process.exitCode = 1;
  });
}
