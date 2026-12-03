#!/usr/bin/env node
/**
 * SolPool Lab CLI — Reproducible Solana LP Backtester & Pool Hygiene Analyzer
 *
 * Usage:
 *   node cli/solpool.mjs --pool Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE --capital 1000 --range 15 --days 30
 *   node cli/solpool.mjs --mint So11111111111111111111111111111111111111112 --capital 2500 --range 20 --days 30
 */

import { classifyPoolRisk, simulateLpBacktest } from '../src/math.mjs';
import {
  fetchPoolDetail,
  fetchPoolOhlcv,
  fetchTokenPools,
  inferPoolFeeRate,
  verifySolanaPoolOnChain,
} from '../src/coingecko.mjs';

function parseArgs(argv) {
  const out = {
    capital: 1000,
    range: 15,
    days: 30,
    mode: 'clmm',
    fee: null,
    mint: null,
    pool: null,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pool') out.pool = argv[++i];
    else if (a === '--mint') out.mint = argv[++i];
    else if (a === '--capital') out.capital = Number(argv[++i]);
    else if (a === '--range') out.range = Number(argv[++i]);
    else if (a === '--days') out.days = Number(argv[++i]);
    else if (a === '--fee') out.fee = Number(argv[++i]);
    else if (a === '--mode') out.mode = argv[++i] === 'v2' ? 'v2' : 'clmm';
    else if (a === '--json') out.json = true;
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

function fmtUsd(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return 'n/a';
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || (!opts.pool && !opts.mint)) {
    console.log(
      'SolPool Lab CLI\n' +
        '  node cli/solpool.mjs --pool <SOLANA_POOL> [--capital 1000] [--range 15] [--days 30] [--mode clmm|v2] [--fee 0.0004] [--json]\n' +
        '  node cli/solpool.mjs --mint <SOLANA_MINT> [--capital 1000] [--range 15] [--days 30] [--json]'
    );
    return;
  }

  const apiKey = process.env.COINGECKO_PRO_API_KEY || '';
  let selectedPool;
  let mintComparison = [];

  if (opts.mint) {
    const res = await fetchTokenPools(opts.mint, { apiKey });
    if (res.pools.length === 0) throw new Error(`No pools found for mint ${opts.mint}`);
    mintComparison = await Promise.all(
      res.pools.slice(0, 5).map(async (p) => {
        const rpc = await verifySolanaPoolOnChain(p.address);
        const enriched = {
          ...p,
          onChainVerified: rpc.verified,
          onChainOwner: rpc.owner,
          feeRate: inferPoolFeeRate(p.dexId, p.name, rpc.owner),
        };
        const risk = classifyPoolRisk(enriched, []);
        return { ...enriched, risk };
      })
    );
    const healthy = mintComparison.find((p) => p.risk.status !== 'warning') || mintComparison[0];
    selectedPool = healthy;
  }

  if (opts.pool) {
    const detail = await fetchPoolDetail(opts.pool, { apiKey });
    const rpc = await verifySolanaPoolOnChain(opts.pool);
    selectedPool = {
      ...detail,
      onChainVerified: rpc.verified,
      onChainOwner: rpc.owner,
      feeRate: opts.fee !== null ? opts.fee : inferPoolFeeRate(detail.dexId, detail.name, rpc.owner),
    };
  }

  const ohlcv = await fetchPoolOhlcv(selectedPool.address, {
    timeframe: 'day',
    limit: opts.days,
    apiKey,
  });

  const sortedAsc = [...ohlcv.candles].sort((a, b) => Number(a[0]) - Number(b[0]));
  const entryPrice = Number(sortedAsc[0][4]);
  const pct = Math.max(0.5, Math.min(95, opts.range)) / 100;
  const pLower = entryPrice * (1 - pct);
  const pUpper = entryPrice * (1 + pct);
  const feeRate = opts.fee !== null ? opts.fee : selectedPool.feeRate;

  const risk = classifyPoolRisk(selectedPool, sortedAsc);
  const sim = simulateLpBacktest({
    candles: sortedAsc,
    capitalUsd: opts.capital,
    pLower,
    pUpper,
    feeRate,
    tvlUsd: selectedPool.tvlUsd,
    mode: opts.mode,
    timeframeHours: 24,
  });

  if (opts.json) {
    console.log(JSON.stringify({ selectedPool, risk, mintComparison, sim }, null, 2));
    return;
  }

  if (mintComparison.length > 0) {
    console.log(`\nTop Solana Pools for Mint ${opts.mint}:`);
    for (const p of mintComparison) {
      const tag = p.risk.warnings.length ? `WARN(${p.risk.warnings.map((w) => w.code).join(',')})` : 'OK';
      console.log(
        `  - ${p.name.padEnd(18)} | ${p.dexId.padEnd(14)} | TVL=${fmtUsd(p.tvlUsd).padStart(14)} | 24hVol=${fmtUsd(
          p.vol24hUsd
        ).padStart(14)} | Fee=${(p.feeRate * 100).toFixed(2)}% | ${tag} | ${p.address}`
      );
    }
  }

  const s = sim.summary;
  console.log(`\n=== SolPool Lab Simulation: ${selectedPool.name} (${selectedPool.dexId}) ===`);
  console.log(`Pool Address     : ${selectedPool.address}`);
  console.log(
    `On-Chain Verify  : ${selectedPool.onChainVerified ? `VERIFIED (${risk.knownDex?.name || selectedPool.onChainOwner})` : 'UNVERIFIED'}`
  );
  console.log(`Hygiene Score    : ${risk.hygieneScore}/100 (${risk.status.toUpperCase()})`);
  for (const w of risk.warnings) {
    console.log(`  [!] ${w.label}: ${w.detail}`);
  }
  console.log(
    `Mode & Range     : ${s.mode.toUpperCase()} | $${s.pLower.toFixed(4)} – $${s.pUpper.toFixed(4)} | Efficiency M=${s.capitalEfficiencyMultiplier.toFixed(2)}x`
  );
  console.log(`Window & Entry   : ${s.candlesCount} candles (${s.spanDays.toFixed(1)}d) | Entry=$${s.entryPrice.toFixed(4)} -> End=$${s.endPrice.toFixed(4)}`);
  console.log(`Initial Split    : ${s.x0.toFixed(4)} base (${s.baseSharePct.toFixed(1)}%) + ${fmtUsd(s.y0)} quote (${s.quoteSharePct.toFixed(1)}%)`);
  console.log(`HODL Value       : ${fmtUsd(s.hodlValueUsd)}`);
  console.log(`LP Position Only : ${fmtUsd(s.lpPositionUsd)} (Impermanent Loss: ${fmtUsd(s.finalIlUsd)} / ${s.finalIlPct.toFixed(2)}%)`);
  console.log(
    `Fees (Conserv.)  : ${fmtUsd(s.totalFeesConservativeUsd)} (APR ${s.annualizedFeeAprConservative.toFixed(2)}%) -> Net ${fmtUsd(
      s.netConservativeUsd
    )} (vs HODL: ${fmtUsd(s.alphaVsHodlConservativeUsd)})`
  );
  console.log(
    `Fees (Active)    : ${fmtUsd(s.totalFeesActiveUsd)} (APR ${s.annualizedFeeAprActive.toFixed(2)}%) -> Net ${fmtUsd(
      s.netActiveUsd
    )} (vs HODL: ${fmtUsd(s.alphaVsHodlActiveUsd)})`
  );
  console.log(
    `Time In Range    : ${s.timeInRangePct.toFixed(1)}% | Max Drawdown: ${s.maxDrawdownPct.toFixed(2)}% | Break-Even: ${
      s.breakEvenDays === null ? 'n/a' : `${s.breakEvenDays.toFixed(1)}d`
    }`
  );
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
