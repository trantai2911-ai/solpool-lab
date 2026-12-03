/**
 * SolPool Lab — Quantitative CLMM & Constant-Product (v2) LP Math Engine
 * Pure zero-dependency ES module shared across Browser UI, Node CLI, and Tests.
 */

export const KNOWN_SOLANA_DEX_PROGRAMS = {
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: {
    name: 'Orca Whirlpool (CLMM)',
    short: 'Orca Whirlpool',
    isClmm: true,
    defaultFeeRate: 0.0004,
  },
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: {
    name: 'Raydium CLMM',
    short: 'Raydium CLMM',
    isClmm: true,
    defaultFeeRate: 0.0025,
  },
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': {
    name: 'Raydium AMM v4 (CPMM)',
    short: 'Raydium v4',
    isClmm: false,
    defaultFeeRate: 0.0025,
  },
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: {
    name: 'Raydium CPMM',
    short: 'Raydium CPMM',
    isClmm: false,
    defaultFeeRate: 0.0025,
  },
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: {
    name: 'Meteora DLMM',
    short: 'Meteora DLMM',
    isClmm: true,
    defaultFeeRate: 0.002,
  },
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: {
    name: 'Meteora Dynamic AMM',
    short: 'Meteora AMM',
    isClmm: false,
    defaultFeeRate: 0.002,
  },
  ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY: {
    name: 'ZeroFi Pool',
    short: 'ZeroFi',
    isClmm: false,
    defaultFeeRate: 0.0005,
  },
};

/**
 * Exact Constant-Product (Uniswap v2 / CPMM) position math & impermanent loss.
 */
export function calcV2Position(capitalUsd, entryPrice, endPrice) {
  if (!(capitalUsd > 0) || !(entryPrice > 0) || !(endPrice > 0)) {
    throw new Error('capitalUsd, entryPrice, and endPrice must be positive numbers.');
  }
  const r = endPrice / entryPrice;
  const x0 = capitalUsd / (2 * entryPrice);
  const y0 = capitalUsd / 2;
  const hodlValueUsd = x0 * endPrice + y0;
  const lpValueUsd = capitalUsd * Math.sqrt(r);
  const ilPct = (2 * Math.sqrt(r)) / (1 + r) - 1;
  const ilUsd = lpValueUsd - hodlValueUsd;
  return {
    x0,
    y0,
    priceRatio: r,
    hodlValueUsd,
    lpValueUsd,
    ilUsd,
    ilPct,
    capitalEfficiencyMultiplier: 1,
  };
}

/**
 * Computes exact Uniswap v3 / Orca Whirlpool / Raydium CLMM liquidity L and initial reserves (x0, y0).
 */
export function calcClmmLiquidity(capitalUsd, entryPrice, pLower, pUpper) {
  if (!(capitalUsd > 0) || !(entryPrice > 0) || !(pLower > 0) || !(pUpper > pLower)) {
    throw new Error('Invalid CLMM parameters: require capitalUsd > 0, entryPrice > 0, 0 < pLower < pUpper.');
  }
  const s0 = Math.sqrt(entryPrice);
  const sa = Math.sqrt(pLower);
  const sb = Math.sqrt(pUpper);
  const capitalEfficiencyMultiplier = 1 / (1 - Math.sqrt(pLower / pUpper));

  if (entryPrice <= pLower) {
    const x0 = capitalUsd / entryPrice;
    const y0 = 0;
    const L = x0 / (1 / sa - 1 / sb);
    return {
      L,
      x0,
      y0,
      baseShare: 1,
      quoteShare: 0,
      capitalEfficiencyMultiplier,
      entryZone: 'below_range',
    };
  }

  if (entryPrice >= pUpper) {
    const x0 = 0;
    const y0 = capitalUsd;
    const L = y0 / (sb - sa);
    return {
      L,
      x0,
      y0,
      baseShare: 0,
      quoteShare: 1,
      capitalEfficiencyMultiplier,
      entryZone: 'above_range',
    };
  }

  const ux = 1 / s0 - 1 / sb;
  const uy = s0 - sa;
  const uVal = ux * entryPrice + uy;
  const L = capitalUsd / uVal;
  const x0 = L * ux;
  const y0 = L * uy;
  return {
    L,
    x0,
    y0,
    baseShare: (x0 * entryPrice) / capitalUsd,
    quoteShare: y0 / capitalUsd,
    capitalEfficiencyMultiplier,
    entryZone: 'in_range',
  };
}

/**
 * Exact piecewise CLMM position value V(P) and reserves (x, y) for liquidity L at spot price P.
 */
export function calcClmmValue(L, pLower, pUpper, price) {
  if (!(L >= 0) || !(pLower > 0) || !(pUpper > pLower) || !(price > 0)) {
    throw new Error('Invalid arguments for calcClmmValue.');
  }
  const sa = Math.sqrt(pLower);
  const sb = Math.sqrt(pUpper);
  const s = Math.sqrt(price);

  if (price <= pLower) {
    const x = L * (1 / sa - 1 / sb);
    return { valueUsd: x * price, x, y: 0, zone: 'below_range' };
  }
  if (price >= pUpper) {
    const y = L * (sb - sa);
    return { valueUsd: y, x: 0, y, zone: 'above_range' };
  }
  const x = L * (1 / s - 1 / sb);
  const y = L * (s - sa);
  return { valueUsd: x * price + y, x, y, zone: 'in_range' };
}

/**
 * Overlap fraction in [0, 1] between a candle's [low, high] range and LP active bounds [pLower, pUpper].
 */
export function calcCandleInRangeFraction(low, high, pLower, pUpper, mode = 'clmm') {
  if (mode === 'v2') return 1;
  const lo = Math.min(low, high);
  const hi = Math.max(low, high);
  if (hi < pLower || lo > pUpper) return 0;
  if (hi === lo) return lo >= pLower && lo <= pUpper ? 1 : 0;
  const overlap = Math.max(0, Math.min(hi, pUpper) - Math.max(lo, pLower));
  return Math.max(0, Math.min(1, overlap / (hi - lo)));
}

/**
 * Classifies pool anomalies and Solana program verification flags to prevent misleading APR traps.
 */
export function classifyPoolRisk(pool, candles = []) {
  const warnings = [];
  const tvlUsd = Number(pool?.tvlUsd || 0);
  const vol24hUsd = Number(pool?.vol24hUsd || 0);
  const turnover = tvlUsd > 0 ? vol24hUsd / tvlUsd : 0;
  const ownerProgram = pool?.onChainOwner || null;
  const knownDex = ownerProgram ? KNOWN_SOLANA_DEX_PROGRAMS[ownerProgram] || null : null;

  if (tvlUsd > 500_000_000 && turnover < 0.005) {
    warnings.push({
      severity: 'high',
      code: 'TVL_ANOMALY',
      label: 'Inflated / Spoofed TVL',
      detail: `Reported TVL ($${(tvlUsd / 1e6).toFixed(1)}M) has ${(turnover * 100).toFixed(3)}% 24h turnover — fee APR estimate is likely distorted.`,
    });
  } else if (tvlUsd > 0 && tvlUsd < 25_000) {
    warnings.push({
      severity: 'medium',
      code: 'THIN_LIQUIDITY',
      label: 'Thin TVL (< $25K)',
      detail: `Low TVL ($${tvlUsd.toFixed(0)}) creates wide slippage and abrupt exit risk.`,
    });
  }

  if (Array.isArray(candles) && candles.length > 0 && candles.length < 7) {
    warnings.push({
      severity: 'medium',
      code: 'YOUNG_POOL',
      label: `Young Pool (${candles.length}d history)`,
      detail: `Only ${candles.length} daily candle(s) available; longer-horizon backtests lack history.`,
    });
  }

  if (pool?.onChainVerified === false) {
    warnings.push({
      severity: 'high',
      code: 'UNVERIFIED_ONCHAIN',
      label: 'Unverified Solana Account',
      detail: 'Pool account was not confirmed on Solana mainnet RPC.',
    });
  }

  const feeRatio = Number(pool?.feeRate || 0);
  if (turnover > 30 && tvlUsd < 100_000) {
    warnings.push({
      severity: 'medium',
      code: 'WASH_TURNOVER',
      label: 'Extreme Turnover Ratio',
      detail: `24h Vol / TVL is ${turnover.toFixed(1)}x (${(feeRatio * 100).toFixed(2)}% fee); verify organic volume before deploying.`,
    });
  }

  const hygieneScore = Math.max(
    0,
    100 -
      warnings.reduce((acc, w) => acc + (w.severity === 'high' ? 45 : 20), 0)
  );

  return {
    hygieneScore,
    status: warnings.some((w) => w.severity === 'high')
      ? 'warning'
      : warnings.length > 0
      ? 'caution'
      : 'healthy',
    turnoverRatio: turnover,
    knownDex,
    warnings,
  };
}

/**
 * Runs deterministic fee-vs-IL simulation across chronological OHLCV candles [ts, open, high, low, close, volumeUsd].
 */
export function simulateLpBacktest({
  candles,
  capitalUsd = 1000,
  pLower,
  pUpper,
  feeRate = 0.0025,
  tvlUsd = 1_000_000,
  mode = 'clmm',
  timeframeHours = 24,
  activeEfficiencyCap = 4.0,
}) {
  if (!Array.isArray(candles) || candles.length < 2) {
    throw new Error('At least 2 OHLCV candles are required to run a simulation.');
  }
  const sorted = [...candles]
    .map((c) => ({
      ts: Number(c[0]),
      open: Number(c[1]),
      high: Number(c[2]),
      low: Number(c[3]),
      close: Number(c[4]),
      volumeUsd: Math.max(0, Number(c[5] || 0)),
    }))
    .filter((c) => Number.isFinite(c.ts) && c.close > 0)
    .sort((a, b) => a.ts - b.ts);

  if (sorted.length < 2) {
    throw new Error('Insufficient valid candles after sanitization.');
  }

  const entryPrice = sorted[0].close;
  const effMode = mode === 'v2' ? 'v2' : 'clmm';
  const lower = effMode === 'v2' ? 0 : Number(pLower > 0 ? pLower : entryPrice * 0.85);
  const upper = effMode === 'v2' ? Infinity : Number(pUpper > lower ? pUpper : entryPrice * 1.15);
  const safeTvl = Math.max(1000, Number(tvlUsd || 1000));
  const poolShare = capitalUsd / (safeTvl + capitalUsd);

  let init;
  if (effMode === 'v2') {
    const v2 = calcV2Position(capitalUsd, entryPrice, entryPrice);
    init = {
      x0: v2.x0,
      y0: v2.y0,
      L: 0,
      capitalEfficiencyMultiplier: 1,
      baseShare: 0.5,
      quoteShare: 0.5,
      entryZone: 'full_range',
    };
  } else {
    const clmm = calcClmmLiquidity(capitalUsd, entryPrice, lower, upper);
    init = {
      ...clmm,
      capitalEfficiencyMultiplier: clmm.capitalEfficiencyMultiplier,
    };
  }

  const activeMultiplier =
    effMode === 'v2' ? 1 : Math.min(activeEfficiencyCap, init.capitalEfficiencyMultiplier);

  let cumFeesConservative = 0;
  let cumFeesActive = 0;
  let inRangeWeightSum = 0;
  let peakConservativeNet = capitalUsd;
  let maxDrawdownPct = 0;

  const points = [];
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    const inRangeFrac =
      i === 0
        ? effMode === 'v2' || (c.close >= lower && c.close <= upper)
          ? 1
          : 0
        : calcCandleInRangeFraction(c.low, c.high, lower, upper, effMode);

    if (i > 0) {
      inRangeWeightSum += inRangeFrac;
      const stepBaseFee = c.volumeUsd * feeRate * poolShare * inRangeFrac;
      cumFeesConservative += stepBaseFee;
      cumFeesActive += stepBaseFee * activeMultiplier;
    }

    const hodlValueUsd = init.x0 * c.close + init.y0;
    const lpPositionUsd =
      effMode === 'v2'
        ? calcV2Position(capitalUsd, entryPrice, c.close).lpValueUsd
        : calcClmmValue(init.L, lower, upper, c.close).valueUsd;

    const ilUsd = lpPositionUsd - hodlValueUsd;
    const netConservativeUsd = lpPositionUsd + cumFeesConservative;
    const netActiveUsd = lpPositionUsd + cumFeesActive;

    if (netConservativeUsd > peakConservativeNet) peakConservativeNet = netConservativeUsd;
    const ddPct =
      peakConservativeNet > 0 ? (netConservativeUsd - peakConservativeNet) / peakConservativeNet : 0;
    if (ddPct < maxDrawdownPct) maxDrawdownPct = ddPct;

    points.push({
      ts: c.ts,
      dateIso: new Date(c.ts * 1000).toISOString().slice(0, 10),
      close: c.close,
      high: c.high,
      low: c.low,
      volumeUsd: c.volumeUsd,
      inRangeFrac,
      hodlValueUsd,
      lpPositionUsd,
      ilUsd,
      ilPct: hodlValueUsd > 0 ? ilUsd / hodlValueUsd : 0,
      cumFeesConservative,
      cumFeesActive,
      netConservativeUsd,
      netActiveUsd,
    });
  }

  const last = points[points.length - 1];
  const steps = Math.max(1, sorted.length - 1);
  const spanDays = Math.max(1 / 24, (steps * timeframeHours) / 24);
  const timeInRangePct = (inRangeWeightSum / steps) * 100;

  const netReturnConservativeUsd = last.netConservativeUsd - capitalUsd;
  const netReturnActiveUsd = last.netActiveUsd - capitalUsd;
  const alphaVsHodlConservativeUsd = last.netConservativeUsd - last.hodlValueUsd;
  const alphaVsHodlActiveUsd = last.netActiveUsd - last.hodlValueUsd;
  const annualizedFeeAprConservative = (cumFeesConservative / capitalUsd) * (365 / spanDays);
  const annualizedFeeAprActive = (cumFeesActive / capitalUsd) * (365 / spanDays);

  const dailyFeeAvgConservative = cumFeesConservative / spanDays;
  const absFinalIl = Math.abs(Math.min(0, last.ilUsd));
  const breakEvenDays =
    absFinalIl === 0
      ? 0
      : dailyFeeAvgConservative > 0
      ? absFinalIl / dailyFeeAvgConservative
      : null;

  const assumptions = [
    `Mode: ${effMode === 'v2' ? 'Full-Range Constant Product (CPMM)' : `Concentrated Liquidity [$${lower.toFixed(4)} – $${upper.toFixed(4)}]`}.`,
    `Pool share modeled as Capital / (TVL + Capital) = ${(poolShare * 100).toFixed(4)}% using constant pool TVL $${safeTvl.toLocaleString('en-US', { maximumFractionDigits: 0 })}.`,
    `Conservative Fee Model: Volume × ${(feeRate * 100).toFixed(3)}% × PoolShare × CandleInRangeOverlap (lower-bound baseline).`,
    `Active-Range Fee Model: Applies min(${activeEfficiencyCap}x, ${init.capitalEfficiencyMultiplier.toFixed(2)}x) CLMM density factor to in-range candles (zero compounding/gas deducted).`,
    `Historical simulation over ${sorted.length} candles (${spanDays.toFixed(1)} days); past DEX fee yield does not guarantee future returns.`,
  ];

  return {
    summary: {
      mode: effMode,
      candlesCount: sorted.length,
      spanDays,
      capitalUsd,
      entryPrice,
      endPrice: last.close,
      pLower: lower,
      pUpper: upper,
      feeRate,
      tvlUsd: safeTvl,
      poolShare,
      x0: init.x0,
      y0: init.y0,
      baseSharePct: init.baseShare * 100,
      quoteSharePct: init.quoteShare * 100,
      capitalEfficiencyMultiplier: init.capitalEfficiencyMultiplier,
      activeMultiplier,
      entryZone: init.entryZone,
      hodlValueUsd: last.hodlValueUsd,
      lpPositionUsd: last.lpPositionUsd,
      finalIlUsd: last.ilUsd,
      finalIlPct: last.ilPct * 100,
      totalFeesConservativeUsd: cumFeesConservative,
      totalFeesActiveUsd: cumFeesActive,
      netConservativeUsd: last.netConservativeUsd,
      netActiveUsd: last.netActiveUsd,
      netReturnConservativeUsd,
      netReturnConservativePct: (netReturnConservativeUsd / capitalUsd) * 100,
      netReturnActiveUsd,
      netReturnActivePct: (netReturnActiveUsd / capitalUsd) * 100,
      alphaVsHodlConservativeUsd,
      alphaVsHodlActiveUsd,
      timeInRangePct,
      maxDrawdownPct: maxDrawdownPct * 100,
      annualizedFeeAprConservative: annualizedFeeAprConservative * 100,
      annualizedFeeAprActive: annualizedFeeAprActive * 100,
      breakEvenDays,
    },
    assumptions,
    points,
  };
}
