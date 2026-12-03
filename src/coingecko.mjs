/**
 * SolPool Lab — CoinGecko Onchain API + Solana Mainnet RPC Client
 * Dual-mode: Works out of the box with CoinGecko Onchain public endpoints
 * (api.geckoterminal.com) AND accepts an optional CoinGecko Analyst/Pro API key
 * (pro-api.coingecko.com/api/v3/onchain) supplied via runtime env or browser session.
 */

import { KNOWN_SOLANA_DEX_PROGRAMS } from './math.mjs';

export const SOLANA_PRESETS = [
  {
    symbol: 'SOL',
    name: 'Solana',
    mint: 'So11111111111111111111111111111111111111112',
    coingeckoId: 'solana',
    defaultPool: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE',
  },
  {
    symbol: 'JUP',
    name: 'Jupiter',
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    coingeckoId: 'jupiter-exchange-solana',
    defaultPool: 'C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg',
  },
  {
    symbol: 'RAY',
    name: 'Raydium',
    mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
    coingeckoId: 'raydium',
    defaultPool: null,
  },
  {
    symbol: 'BONK',
    name: 'Bonk',
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    coingeckoId: 'bonk',
    defaultPool: null,
  },
  {
    symbol: 'WIF',
    name: 'dogwifhat',
    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    coingeckoId: 'dogwifcoin',
    defaultPool: null,
  },
];

const SOLANA_RPC_URL = 'https://api.mainnet-beta.solana.com';
const PUBLIC_ONCHAIN_BASE = 'https://api.geckoterminal.com/api/v2';
const PRO_ONCHAIN_BASE = 'https://pro-api.coingecko.com/api/v3/onchain';

export function inferPoolFeeRate(dexId = '', poolName = '', onChainOwner = null) {
  const nameLower = String(poolName || '').toLowerCase();
  const explicitMatch = nameLower.match(/(0\.01|0\.02|0\.04|0\.05|0\.1|0\.15|0\.2|0\.25|0\.3|0\.5|1\.0|1)\s*%/);
  if (explicitMatch) {
    return Number(explicitMatch[1]) / 100;
  }
  if (onChainOwner && KNOWN_SOLANA_DEX_PROGRAMS[onChainOwner]) {
    return KNOWN_SOLANA_DEX_PROGRAMS[onChainOwner].defaultFeeRate;
  }
  const d = String(dexId || '').toLowerCase();
  if (d.includes('orca')) return 0.0004;
  if (d.includes('raydium')) return 0.0025;
  if (d.includes('meteora')) return 0.002;
  if (d.includes('zerofi')) return 0.0005;
  return 0.0025;
}

async function fetchJsonWithOnchainFallback(path, { apiKey = '', fetchImpl = fetch } = {}) {
  const cleanKey = String(apiKey || '').trim();
  if (cleanKey) {
    try {
      const proRes = await fetchImpl(`${PRO_ONCHAIN_BASE}${path}`, {
        headers: {
          Accept: 'application/json',
          'x-cg-pro-api-key': cleanKey,
        },
      });
      if (proRes.ok) {
        return { data: await proRes.json(), source: 'coingecko-pro-onchain' };
      }
    } catch {
      // Fallback transparently to CoinGecko Onchain public endpoint if Pro call fails
    }
  }

  const pubRes = await fetchImpl(`${PUBLIC_ONCHAIN_BASE}${path}`, {
    headers: { Accept: 'application/json' },
  });
  if (!pubRes.ok) {
    const body = await pubRes.text().catch(() => '');
    throw new Error(`CoinGecko Onchain HTTP ${pubRes.status} for ${path}: ${body.slice(0, 180)}`);
  }
  return { data: await pubRes.json(), source: 'coingecko-onchain-public' };
}

function normalizePoolResource(item, source) {
  const attr = item?.attributes || {};
  const rel = item?.relationships || {};
  const dexId = rel?.dex?.data?.id || attr?.dex_id || 'unknown';
  const name = attr?.name || attr?.address || 'Unknown Pool';
  return {
    address: attr?.address || item?.id?.split('_').pop() || '',
    name,
    dexId,
    tvlUsd: Number(attr?.reserve_in_usd || 0),
    vol24hUsd: Number(attr?.volume_usd?.h24 || 0),
    vol1hUsd: Number(attr?.volume_usd?.h1 || 0),
    priceUsd: Number(attr?.base_token_price_usd || 0),
    quotePriceUsd: Number(attr?.quote_token_price_usd || 0),
    priceChange24hPct: Number(attr?.price_change_percentage?.h24 || 0),
    poolCreatedAt: attr?.pool_created_at || null,
    fdvUsd: Number(attr?.fdv_usd || 0),
    feeRate: inferPoolFeeRate(dexId, name, null),
    baseTokenId: rel?.base_token?.data?.id || null,
    quoteTokenId: rel?.quote_token?.data?.id || null,
    dataSource: source,
  };
}

export async function fetchTokenPools(mintAddress, { apiKey = '', page = 1, fetchImpl = fetch } = {}) {
  const cleanMint = String(mintAddress || '').trim();
  if (!cleanMint) throw new Error('Token mint address is required.');
  const { data, source } = await fetchJsonWithOnchainFallback(
    `/networks/solana/tokens/${encodeURIComponent(cleanMint)}/pools?page=${page}`,
    { apiKey, fetchImpl }
  );
  const list = Array.isArray(data?.data) ? data.data : [];
  return {
    source,
    pools: list.map((item) => normalizePoolResource(item, source)),
  };
}

export async function fetchPoolDetail(poolAddress, { apiKey = '', fetchImpl = fetch } = {}) {
  const cleanPool = String(poolAddress || '').trim();
  if (!cleanPool) throw new Error('Pool address is required.');
  const { data, source } = await fetchJsonWithOnchainFallback(
    `/networks/solana/pools/${encodeURIComponent(cleanPool)}`,
    { apiKey, fetchImpl }
  );
  if (!data?.data) throw new Error(`Pool ${cleanPool} not found on CoinGecko Onchain.`);
  return normalizePoolResource(data.data, source);
}

export async function fetchPoolOhlcv(
  poolAddress,
  { timeframe = 'day', aggregate = 1, limit = 30, apiKey = '', fetchImpl = fetch } = {}
) {
  const cleanPool = String(poolAddress || '').trim();
  const tf = timeframe === 'hour' ? 'hour' : timeframe === 'minute' ? 'minute' : 'day';
  const clampedLimit = Math.max(2, Math.min(100, Number(limit || 30)));
  const { data, source } = await fetchJsonWithOnchainFallback(
    `/networks/solana/pools/${encodeURIComponent(cleanPool)}/ohlcv/${tf}?aggregate=${aggregate}&limit=${clampedLimit}`,
    { apiKey, fetchImpl }
  );
  const candles = data?.data?.attributes?.ohlcv_list || [];
  return {
    source,
    timeframe: tf,
    candles,
  };
}

export async function verifySolanaPoolOnChain(poolAddress, { fetchImpl = fetch, rpcUrl = SOLANA_RPC_URL } = {}) {
  const cleanPool = String(poolAddress || '').trim();
  try {
    const res = await fetchImpl(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getAccountInfo',
        params: [cleanPool, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }],
      }),
    });
    if (!res.ok) {
      return { verified: false, owner: null, lamports: 0, dexInfo: null, error: `RPC HTTP ${res.status}` };
    }
    const payload = await res.json();
    const val = payload?.result?.value;
    if (!val) {
      return { verified: false, owner: null, lamports: 0, dexInfo: null, error: 'Account not found' };
    }
    const owner = val.owner || null;
    return {
      verified: Boolean(owner),
      owner,
      lamports: Number(val.lamports || 0),
      dexInfo: owner ? KNOWN_SOLANA_DEX_PROGRAMS[owner] || null : null,
      error: null,
    };
  } catch (err) {
    return { verified: false, owner: null, lamports: 0, dexInfo: null, error: err.message };
  }
}

export async function fetchSolanaSpotReference({ apiKey = '', fetchImpl = fetch } = {}) {
  const ids = SOLANA_PRESETS.map((p) => p.coingeckoId).join(',');
  const cleanKey = String(apiKey || '').trim();
  const base = cleanKey ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
  const headers = { Accept: 'application/json' };
  if (cleanKey) headers['x-cg-pro-api-key'] = cleanKey;
  const res = await fetchImpl(
    `${base}/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`,
    { headers }
  );
  if (!res.ok) return {};
  return res.json();
}
