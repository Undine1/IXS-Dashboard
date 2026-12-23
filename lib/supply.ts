import type { TokenBurnStats } from '../types';
import { ROBINHOOD } from './robinhoodConfig';

// Both raw amounts must come from the same Robinhood IXS balance read.
export function isBurnStats(value: unknown): value is TokenBurnStats {
  const stats = value as Partial<TokenBurnStats> | null;
  return stats?.chainId === ROBINHOOD.chainId && stats.token === ROBINHOOD.token &&
    stats.address === ROBINHOOD.deadAddress &&
    typeof stats.totalSupplyRaw === 'string' && /^[1-9]\d{0,77}$/.test(stats.totalSupplyRaw) &&
    typeof stats.totalBurned === 'string' && /^(0|[1-9]\d{0,77})$/.test(stats.totalBurned) &&
    BigInt(stats.totalBurned) <= BigInt(stats.totalSupplyRaw);
}

// Scale before converting to Number to avoid rounding large raw balances twice.
function tokens(raw: bigint) {
  return Number(`${raw}e-18`);
}

export function supplyFigures(stats: TokenBurnStats) {
  const supply = BigInt(stats.totalSupplyRaw);
  const burned = BigInt(stats.totalBurned);
  return {
    total_supply: tokens(supply),
    total_tokens_burned: tokens(burned),
    circulating_supply: tokens(supply - burned),
    burnedPct: Number(burned) / Number(supply) * 100,
  };
}
