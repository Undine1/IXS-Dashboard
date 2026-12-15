import { NextResponse } from 'next/server';
import { robinhoodRankings } from '@/lib/robinhoodHolders';
import snapshot from '@/data/robinhood_holders.json';

export const runtime = 'nodejs';
export const dynamic = 'force-static';
export const revalidate = false;

export function GET() {
  return NextResponse.json(robinhoodRankings(snapshot), {
    headers: {
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Vercel-CDN-Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
