import {
  poolReserveReadKey,
  type PrefetchedOnchainReads,
} from './onchainReadKeys';
import { POOLS } from './poolsConfig';
import {
  createMulticall3ReadGroups,
  prefetchMulticall3Reads,
  type Multicall3ReadGroups,
} from './rpcReadBatch';

export function createSnapshotRpcReadGroups(): Multicall3ReadGroups {
  const grouped = createMulticall3ReadGroups();
  const seen = new Set<string>();

  for (const pool of POOLS) {
    const key = poolReserveReadKey(pool.network, pool.address);
    if (seen.has(key)) continue;
    seen.add(key);
    grouped[pool.network].push({
      key,
      target: pool.address,
      allowFailure: true,
      callData: '0x0902f1ac',
    });
  }

  return grouped;
}

export async function prefetchSnapshotRpcReads(): Promise<PrefetchedOnchainReads> {
  const grouped = createSnapshotRpcReadGroups();

  return prefetchMulticall3Reads(grouped, {
    logContext: 'onchain-snapshot',
    recordFailedSubcalls: true,
  });
}
