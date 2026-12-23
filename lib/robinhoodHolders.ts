import { formatTokenAmount } from '../scripts/holder_amount';
import { ROBINHOOD } from './robinhoodConfig';
import { robinhoodHolderLabel } from './robinhoodHolderLabels';

export interface RobinhoodHolderSnapshot {
  chainId: number;
  token: string;
  blockNumber: number;
  finalizedBlock: number;
  blockHash: string;
  lastRefreshed: string;
  totalSupplyRaw: string;
  balances: Record<string, string>;
  // Keep zeroed senders until their outgoing transfer finalizes.
  pendingAddresses?: string[];
}

const excluded = new Set([
  '0x0000000000000000000000000000000000000000',
  ROBINHOOD.deadAddress,
  ROBINHOOD.token,
]);

// Check the complete set before filtering or publishing. A missing positive
// holder, even below #500, would otherwise silently affect ranks and the count.
export function validatedRobinhoodBalances(snapshot: RobinhoodHolderSnapshot) {
  if (snapshot?.chainId !== ROBINHOOD.chainId || snapshot.token !== ROBINHOOD.token ||
      !Number.isSafeInteger(snapshot.blockNumber) || snapshot.blockNumber < 1 ||
      !Number.isSafeInteger(snapshot.finalizedBlock) || snapshot.finalizedBlock < 1 ||
      snapshot.finalizedBlock > snapshot.blockNumber ||
      !/^0x[0-9a-f]{64}$/.test(snapshot.blockHash) || !Number.isFinite(Date.parse(snapshot.lastRefreshed)) ||
      typeof snapshot.totalSupplyRaw !== 'string' || !/^[1-9]\d{0,77}$/.test(snapshot.totalSupplyRaw)) {
    throw new Error('Invalid Robinhood IXS checkpoint');
  }
  const entries = Object.entries(snapshot.balances).map(([holder, raw]) => {
    if (!/^0x[0-9a-f]{40}$/.test(holder) || typeof raw !== 'string' || !/^[1-9]\d{0,77}$/.test(raw)) {
      throw new Error('Invalid Robinhood holder or balance');
    }
    return { holder, amount: BigInt(raw) };
  });
  if (entries.reduce((sum, { amount }) => sum + amount, BigInt(0)) !== BigInt(snapshot.totalSupplyRaw)) {
    throw new Error('Robinhood IXS balances do not reconcile to total supply');
  }
  return entries;
}

export function robinhoodRankings(snapshot: RobinhoodHolderSnapshot) {
  const entries = validatedRobinhoodBalances(snapshot);
  const ranked = entries.filter(({ holder }) => !excluded.has(holder));
  ranked.sort((a, b) => a.amount === b.amount
    ? a.holder.localeCompare(b.holder) : a.amount > b.amount ? -1 : 1);
  if (!ranked.length) throw new Error('No eligible Robinhood IXS holders');
  return {
    ok: true,
    chainId: ROBINHOOD.chainId,
    token: ROBINHOOD.token,
    blockNumber: snapshot.blockNumber,
    // Keep headroom for Hide Named, as in the combined snapshot.
    rows: ranked.slice(0, 600).map(({ holder, amount }, index) => ({
      rank: index + 1,
      holder,
      chainsHolding: 1,
      totalIxs: formatTokenAmount(amount, 18),
      ...robinhoodHolderLabel(holder),
    })),
    totalRowCount: ranked.length,
    lastRefreshed: snapshot.lastRefreshed,
  };
}
