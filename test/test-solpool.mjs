import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calcCandleInRangeFraction,
  calcClmmLiquidity,
  calcClmmValue,
  calcV2Position,
  classifyPoolRisk,
  KNOWN_SOLANA_DEX_PROGRAMS,
  simulateLpBacktest,
} from '../src/math.mjs';
import { fetchPoolOhlcv, verifySolanaPoolOnChain } from '../src/coingecko.mjs';

test('1. V2 constant-product impermanent loss exact invariants', () => {
  const flat = calcV2Position(1000, 100, 100);
  assert.ok(Math.abs(flat.ilPct) < 1e-12);
  assert.ok(Math.abs(flat.lpValueUsd - 1000) < 1e-12);

  // 2x price move => IL = 2*sqrt(2)/3 - 1 = -5.71909584179366%
  const doubled = calcV2Position(1000, 100, 200);
  const expectedIl2x = (2 * Math.SQRT2) / 3 - 1;
  assert.ok(Math.abs(doubled.ilPct - expectedIl2x) < 1e-10);
  assert.ok(Math.abs(doubled.hodlValueUsd - 1500) < 1e-10);
  assert.ok(Math.abs(doubled.lpValueUsd - 1000 * Math.SQRT2) < 1e-9);

  // 0.5x price move => identical relative IL percentage
  const halved = calcV2Position(1000, 100, 50);
  assert.ok(Math.abs(halved.ilPct - expectedIl2x) < 1e-10);
});

test('2. CLMM exact liquidity, boundary continuity, entry conservation, and IL <= 0 invariant', () => {
  const cap = 1000;
  const p0 = 100;
  const pa = 80;
  const pb = 125;
  const clmm = calcClmmLiquidity(cap, p0, pa, pb);

  // Entry value identity V(p0) === capitalUsd
  const atEntry = calcClmmValue(clmm.L, pa, pb, p0);
  assert.ok(Math.abs(atEntry.valueUsd - cap) < 1e-9, `Expected ${cap}, got ${atEntry.valueUsd}`);

  // Continuity at lower bound p = pa and upper bound p = pb
  const justBelow = calcClmmValue(clmm.L, pa, pb, pa - 1e-7);
  const justAbove = calcClmmValue(clmm.L, pa, pb, pa + 1e-7);
  assert.ok(Math.abs(justBelow.valueUsd - justAbove.valueUsd) < 1e-4);

  const upperLeft = calcClmmValue(clmm.L, pa, pb, pb - 1e-7);
  const upperRight = calcClmmValue(clmm.L, pa, pb, pb + 1e-7);
  assert.ok(Math.abs(upperLeft.valueUsd - upperRight.valueUsd) < 1e-4);
  assert.equal(upperRight.x, 0);

  // Impermanent loss invariant: for every spot price P > 0, LP_ex_fees(P) <= HODL(P)
  for (let p = 30; p <= 220; p += 10) {
    const lpVal = calcClmmValue(clmm.L, pa, pb, p).valueUsd;
    const hodlVal = clmm.x0 * p + clmm.y0;
    assert.ok(lpVal <= hodlVal + 1e-9, `Invariant failed at P=${p}: lp=${lpVal} > hodl=${hodlVal}`);
  }
});

test('3. Candle in-range overlap edge cases', () => {
  assert.equal(calcCandleInRangeFraction(70, 79, 80, 120, 'clmm'), 0);
  assert.equal(calcCandleInRangeFraction(121, 140, 80, 120, 'clmm'), 0);
  assert.equal(calcCandleInRangeFraction(90, 110, 80, 120, 'clmm'), 1);
  assert.ok(Math.abs(calcCandleInRangeFraction(70, 90, 80, 120, 'clmm') - 0.5) < 1e-12);
  assert.equal(calcCandleInRangeFraction(100, 100, 80, 120, 'clmm'), 1);
  assert.equal(calcCandleInRangeFraction(70, 75, 80, 120, 'v2'), 1);
});

test('4. Deterministic backtest output & fee accrual checks', () => {
  const candles = [
    [1796000000, 100, 102, 98, 100, 1_000_000],
    [1796086400, 100, 105, 95, 102, 2_000_000],
    [1796172800, 102, 106, 98, 100, 2_000_000],
  ];
  const sim = simulateLpBacktest({
    candles,
    capitalUsd: 1000,
    pLower: 85,
    pUpper: 115,
    feeRate: 0.0025,
    tvlUsd: 999_000,
    mode: 'clmm',
  });
  // Pool share = 1000 / 1,000,000 = 0.001; total vol on steps 1+2 = 4,000,000 -> fee = 4M * 0.0025 * 0.001 = $10.00
  assert.ok(Math.abs(sim.summary.totalFeesConservativeUsd - 10) < 1e-9);
  assert.equal(sim.summary.timeInRangePct, 100);
  assert.ok(sim.assumptions.length >= 4);
  assert.ok(Math.abs(sim.summary.finalIlUsd) < 1e-9); // ended at entryPrice 100
});

test('5. Anomaly detector catches spoofed $2.07B TVL & young pools cleanly', () => {
  const fakePool = {
    address: '8cMgHPCdGTUxRgxtbBWss47dVK7Qeqi6F6Y4sPmDkatZ',
    name: 'MONERO / SOL',
    tvlUsd: 2_074_080_431,
    vol24hUsd: 2_067_611,
    onChainVerified: true,
    onChainOwner: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
  };
  const risk = classifyPoolRisk(fakePool, [
    [1, 10, 11, 9, 10, 100],
    [2, 10, 11, 9, 10, 100],
  ]);
  const codes = risk.warnings.map((w) => w.code);
  assert.ok(codes.includes('TVL_ANOMALY'));
  assert.ok(codes.includes('YOUNG_POOL'));
  assert.equal(risk.status, 'warning');
});

test('6. Live integration: Orca SOL/USDC CoinGecko OHLCV + Solana Mainnet RPC verification', async () => {
  const pool = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE';
  const [ohlcv, rpc] = await Promise.all([
    fetchPoolOhlcv(pool, { timeframe: 'day', limit: 30 }),
    verifySolanaPoolOnChain(pool),
  ]);
  assert.ok(ohlcv.candles.length >= 25, `Expected >= 25 candles, got ${ohlcv.candles.length}`);
  assert.equal(rpc.verified, true);
  assert.equal(rpc.owner, 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc');
  assert.equal(KNOWN_SOLANA_DEX_PROGRAMS[rpc.owner].short, 'Orca Whirlpool');
});
