import type { TokenBurnStats } from '@/types';
import { isBurnStats } from './supply';

export async function fetchTokenBurnStatsFromAPI(): Promise<TokenBurnStats | null> {
  try {
    const response = await fetch('/api/burnStats');
    if (!response.ok) return null;
    const data: unknown = await response.json();
    return isBurnStats(data) ? data : null;
  } catch (error) {
    console.error('[Client] Error fetching burn stats:', error);
    return null;
  }
}
