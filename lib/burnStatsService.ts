import type { TokenBurnStats } from '../types';
import { executeMulticall3WithRpcUrls } from './multicall3';
import { readSnapshotSection } from './onchainSnapshot';
import { ROBINHOOD } from './robinhoodConfig';
import { getRobinhoodRpcUrls } from './rpc';
import { isBurnStats } from './supply';

type BurnStatsServiceResult = {
  payload: TokenBurnStats | null;
  healthy: boolean;
  fromCache: boolean;
};

export function robinhoodBurnStats(totalSupplyRaw: string, totalBurned: string): TokenBurnStats {
  const stats = {
    chainId: ROBINHOOD.chainId, token: ROBINHOOD.token, address: ROBINHOOD.deadAddress,
    totalSupplyRaw, totalBurned,
  };
  if (!isBurnStats(stats)) throw new Error('Invalid Robinhood burn balance or supply');
  return stats;
}

// Best-effort per-instance cache. This is lost on serverless cold starts and is
// NOT a correctness guarantee — the durable layer is the CDN (s-maxage set by
// the routes). Only healthy payloads are stored.
const CACHE_DURATION = 60 * 60 * 1000; // 1 hour in milliseconds
let cachedData: TokenBurnStats | null = null;
let lastFetchTime = 0;
let burnStatsInFlight: Promise<BurnStatsServiceResult> | null = null;

function computeBurnStatsSingleFlight(): Promise<BurnStatsServiceResult> {
  if (burnStatsInFlight) return burnStatsInFlight;

  const pending = computeBurnStats().finally(() => {
    if (burnStatsInFlight === pending) {
      burnStatsInFlight = null;
    }
  });
  burnStatsInFlight = pending;
  return pending;
}

export async function getBurnStatsBody(
  options: { forceFresh?: boolean } = {},
): Promise<BurnStatsServiceResult> {
  const forceFresh = Boolean(options.forceFresh);

  if (!forceFresh) {
    // The hourly pipeline snapshots this data; only sections that fetched
    // healthily are stored, so a stored section can be served as-is.
    const snapshot = readSnapshotSection('burnStats');
    if (isBurnStats(snapshot?.data)) {
      return { payload: snapshot.data, healthy: true, fromCache: true };
    }

    if (cachedData && Date.now() - lastFetchTime < CACHE_DURATION) {
      return { payload: cachedData, healthy: true, fromCache: true };
    }
  }

  const result = await computeBurnStatsSingleFlight();

  if (result.healthy) {
    cachedData = result.payload;
    lastFetchTime = Date.now();
  }

  return result;
}

// One atomic read for live requests or a missing/stale holder checkpoint.
export async function computeBurnStats(): Promise<BurnStatsServiceResult> {
  try {
    const { token, deadAddress } = ROBINHOOD;
    const results = await executeMulticall3WithRpcUrls(getRobinhoodRpcUrls(), [
      { target: '0xca11bde05977b3631167028862be2a173976ca11', callData: '0x3408e470' },
      { target: token, callData: '0x313ce567' },
      { target: token, callData: '0x18160ddd' },
      { target: token, callData: '0x70a08231' + deadAddress.slice(2).padStart(64, '0') },
    ]);
    const [chain, decimals, supply, burned] = results.map(({ success, returnData }) => {
      if (!success || !/^0x[0-9a-f]{64}$/i.test(returnData)) throw new Error('Invalid burn read');
      return BigInt(returnData);
    });
    if (chain !== BigInt(ROBINHOOD.chainId) || decimals !== BigInt(18)) {
      throw new Error('Unexpected Robinhood chain or token decimals');
    }
    const payload = robinhoodBurnStats(supply.toString(), burned.toString());
    return { payload, healthy: true, fromCache: false };
  } catch (error) {
    console.error('[burnStats] Robinhood read failed:', error);
    return { payload: null, healthy: false, fromCache: false };
  }
}
