import { classifyPoolRisk, simulateLpBacktest } from './src/math.mjs';
import {
  fetchPoolDetail,
  fetchPoolOhlcv,
  fetchTokenPools,
  inferPoolFeeRate,
  SOLANA_PRESETS,
  verifySolanaPoolOnChain,
} from './src/coingecko.mjs';

const state = {
  apiKey: sessionStorage.getItem('cg_pro_key') || '',
  pools: [],
  selectedPool: null,
  candles: [],
  mode: 'clmm',
  rangePct: 15,
  lastSimulation: null,
};

const el = {
  cgKeyInput: document.getElementById('cgKeyInput'),
  saveKeyBtn: document.getElementById('saveKeyBtn'),
  dataSourceBadge: document.getElementById('dataSourceBadge'),
  addressInput: document.getElementById('addressInput'),
  lookupType: document.getElementById('lookupType'),
  lookupForm: document.getElementById('lookupForm'),
  statusBar: document.getElementById('statusBar'),
  poolCountBadge: document.getElementById('poolCountBadge'),
  poolsBody: document.getElementById('poolsBody'),
  selectedPoolTag: document.getElementById('selectedPoolTag'),
  capitalInput: document.getElementById('capitalInput'),
  pLowerInput: document.getElementById('pLowerInput'),
  pUpperInput: document.getElementById('pUpperInput'),
  rangeLabel: document.getElementById('rangeLabel'),
  rangePresetGroup: document.getElementById('rangePresetGroup'),
  feeInput: document.getElementById('feeInput'),
  lookbackSelect: document.getElementById('lookbackSelect'),
  runSimBtn: document.getElementById('runSimBtn'),
  exportJsonBtn: document.getElementById('exportJsonBtn'),
  exportCsvBtn: document.getElementById('exportCsvBtn'),
  copyCliBtn: document.getElementById('copyCliBtn'),
  cliCommand: document.getElementById('cliCommand'),
  poolWarningBanner: document.getElementById('poolWarningBanner'),
  priceChartWrap: document.getElementById('priceChartWrap'),
  equityChartWrap: document.getElementById('equityChartWrap'),
  assumptionsList: document.getElementById('assumptionsList'),
  kpiNetCons: document.getElementById('kpiNetCons'),
  kpiAlphaCons: document.getElementById('kpiAlphaCons'),
  kpiNetActive: document.getElementById('kpiNetActive'),
  kpiAlphaActive: document.getElementById('kpiAlphaActive'),
  kpiIl: document.getElementById('kpiIl'),
  kpiHodlEnd: document.getElementById('kpiHodlEnd'),
  kpiFees: document.getElementById('kpiFees'),
  kpiApr: document.getElementById('kpiApr'),
  kpiInRange: document.getElementById('kpiInRange'),
  kpiEff: document.getElementById('kpiEff'),
  kpiSplit: document.getElementById('kpiSplit'),
  kpiPriceMove: document.getElementById('kpiPriceMove'),
};

function fmtUsd(n, signed = false) {
  if (!Number.isFinite(n)) return 'n/a';
  const sign = n < 0 ? '-' : signed && n > 0 ? '+' : '';
  return `${sign}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtCompact(n) {
  if (!Number.isFinite(n)) return '$0';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function setStatus(msg) {
  el.statusBar.textContent = msg;
}

function renderPoolsTable() {
  el.poolCountBadge.textContent = `${state.pools.length} verified pools`;
  if (state.pools.length === 0) {
    el.poolsBody.innerHTML = '<tr><td colspan="8" class="empty-cell">No pools found.</td></tr>';
    return;
  }
  el.poolsBody.innerHTML = state.pools
    .map((p) => {
      const selected = state.selectedPool?.address === p.address;
      const risk = p.risk;
      const dexLabel = risk.knownDex?.short || p.dexId;
      const statusBadge =
        risk.status === 'warning'
          ? `<span class="badge badge-warn" title="${risk.warnings.map((w) => w.detail).join(' ')}">${risk.warnings[0]?.label || 'Warning'}</span>`
          : risk.status === 'caution'
          ? `<span class="badge badge-caution" title="${risk.warnings.map((w) => w.detail).join(' ')}">${risk.warnings[0]?.label || 'Caution'}</span>`
          : `<span class="badge badge-ok">Healthy (${risk.hygieneScore}/100)</span>`;

      const rpcTag = p.onChainVerified
        ? `<span class="badge badge-info" title="Owner: ${p.onChainOwner}">${dexLabel}</span>`
        : `<span class="badge badge-neutral">${dexLabel}</span>`;

      return `<tr class="${selected ? 'selected-row' : ''}">
        <td><strong>${p.name}</strong><br><span class="muted" style="font-family:var(--mono);font-size:0.74rem">${p.address.slice(0, 6)}…${p.address.slice(-4)}</span></td>
        <td>${rpcTag}</td>
        <td class="num">${fmtCompact(p.tvlUsd)}</td>
        <td class="num">${fmtCompact(p.vol24hUsd)}</td>
        <td class="num">${(risk.turnoverRatio * 100).toFixed(1)}%</td>
        <td class="num">${(p.feeRate * 100).toFixed(2)}%</td>
        <td>${statusBadge}</td>
        <td><button type="button" class="btn btn-ghost sim-pool-btn" data-addr="${p.address}">${selected ? 'Active' : 'Simulate'}</button></td>
      </tr>`;
    })
    .join('');

  el.poolsBody.querySelectorAll('.sim-pool-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = state.pools.find((p) => p.address === btn.dataset.addr);
      if (target) selectPoolAndSimulate(target);
    });
  });
}

function updateCliSnippet() {
  if (!state.selectedPool) return;
  const [, limit] = el.lookbackSelect.value.split(':');
  const cap = Number(el.capitalInput.value || 1000);
  const fee = (Number(el.feeInput.value || 0.25) / 100).toFixed(4);
  el.cliCommand.textContent = `node cli/solpool.mjs --pool ${state.selectedPool.address} --capital ${cap} --range ${state.rangePct} --days ${limit} --mode ${state.mode} --fee ${fee}`;
}

function syncBoundsFromPct(entryPrice) {
  const frac = state.rangePct / 100;
  el.pLowerInput.value = (entryPrice * (1 - frac)).toFixed(4);
  el.pUpperInput.value = (entryPrice * (1 + frac)).toFixed(4);
  el.rangeLabel.textContent = `±${state.rangePct}%`;
}

function runSimulation(preserveCustomBounds = false) {
  if (!state.selectedPool || state.candles.length < 2) return;
  const sortedAsc = [...state.candles].sort((a, b) => Number(a[0]) - Number(b[0]));
  const entryPrice = Number(sortedAsc[0][4]);
  if (!preserveCustomBounds || !(Number(el.pLowerInput.value) > 0 && Number(el.pUpperInput.value) > Number(el.pLowerInput.value))) {
    syncBoundsFromPct(entryPrice);
  }

  const capitalUsd = Math.max(10, Number(el.capitalInput.value || 1000));
  const pLower = Number(el.pLowerInput.value);
  const pUpper = Number(el.pUpperInput.value);
  const feeRate = Math.max(0.0001, Number(el.feeInput.value || 0.04) / 100);
  const [tf] = el.lookbackSelect.value.split(':');

  const sim = simulateLpBacktest({
    candles: sortedAsc,
    capitalUsd,
    pLower,
    pUpper,
    feeRate,
    tvlUsd: state.selectedPool.tvlUsd,
    mode: state.mode,
    timeframeHours: tf === 'hour' ? 1 : 24,
  });

  const risk = classifyPoolRisk(state.selectedPool, sortedAsc);
  state.lastSimulation = { pool: state.selectedPool, risk, ...sim };
  renderSimulation(sim, risk);
  updateCliSnippet();
}

function renderSimulation(sim, risk) {
  const s = sim.summary;

  if (risk.warnings.length > 0) {
    el.poolWarningBanner.classList.remove('hidden');
    el.poolWarningBanner.innerHTML = risk.warnings
      .map((w) => `<strong>[${w.label}]</strong> ${w.detail}`)
      .join('<br>');
  } else {
    el.poolWarningBanner.classList.add('hidden');
  }

  el.kpiNetCons.textContent = `${fmtUsd(s.netReturnConservativeUsd, true)} (${s.netReturnConservativePct >= 0 ? '+' : ''}${s.netReturnConservativePct.toFixed(2)}%)`;
  el.kpiNetCons.className = `kpi-val ${s.netReturnConservativeUsd >= 0 ? 'pos' : 'neg'}`;
  el.kpiAlphaCons.textContent = `vs HODL: ${fmtUsd(s.alphaVsHodlConservativeUsd, true)}`;
  el.kpiAlphaCons.className = `kpi-sub ${s.alphaVsHodlConservativeUsd >= 0 ? 'pos' : 'neg'}`;

  el.kpiNetActive.textContent = `${fmtUsd(s.netReturnActiveUsd, true)} (${s.netReturnActivePct >= 0 ? '+' : ''}${s.netReturnActivePct.toFixed(2)}%)`;
  el.kpiNetActive.className = `kpi-val ${s.netReturnActiveUsd >= 0 ? 'pos' : 'neg'}`;
  el.kpiAlphaActive.textContent = `vs HODL: ${fmtUsd(s.alphaVsHodlActiveUsd, true)}`;
  el.kpiAlphaActive.className = `kpi-sub ${s.alphaVsHodlActiveUsd >= 0 ? 'pos' : 'neg'}`;

  el.kpiIl.textContent = `${fmtUsd(s.finalIlUsd, true)} (${s.finalIlPct.toFixed(2)}%)`;
  el.kpiIl.className = `kpi-val ${s.finalIlUsd < -0.01 ? 'neg' : ''}`;
  el.kpiHodlEnd.textContent = `HODL End: ${fmtUsd(s.hodlValueUsd)} (LP: ${fmtUsd(s.lpPositionUsd)})`;

  el.kpiFees.textContent = `${fmtUsd(s.totalFeesConservativeUsd)} – ${fmtUsd(s.totalFeesActiveUsd)}`;
  el.kpiApr.textContent = `APR: ${s.annualizedFeeAprConservative.toFixed(1)}% – ${s.annualizedFeeAprActive.toFixed(1)}% · Break-even: ${s.breakEvenDays === null ? 'n/a' : `${s.breakEvenDays.toFixed(0)}d`}`;

  el.kpiInRange.textContent = `${s.timeInRangePct.toFixed(1)}% in range`;
  el.kpiEff.textContent = `Eff: ${s.capitalEfficiencyMultiplier.toFixed(2)}x · Max DD: ${s.maxDrawdownPct.toFixed(2)}%`;

  el.kpiSplit.textContent = `${s.baseSharePct.toFixed(0)}% / ${s.quoteSharePct.toFixed(0)}%`;
  el.kpiPriceMove.textContent = `$${s.entryPrice.toFixed(3)} -> $${s.endPrice.toFixed(3)}`;

  el.assumptionsList.innerHTML = sim.assumptions.map((a) => `<li>${a}</li>`).join('');

  renderPriceChart(sim.points, s);
  renderEquityChart(sim.points);
}

function renderPriceChart(points, summary) {
  const W = 760;
  const H = 220;
  const pad = { l: 58, r: 16, t: 14, b: 26 };
  const vals = points.flatMap((p) => [p.low, p.high, p.close]);
  if (summary.mode === 'clmm') vals.push(summary.pLower, summary.pUpper);
  const minY = Math.min(...vals) * 0.96;
  const maxY = Math.max(...vals) * 1.04;
  const spanY = Math.max(1e-9, maxY - minY);
  const xAt = (i) => pad.l + (i / Math.max(1, points.length - 1)) * (W - pad.l - pad.r);
  const yAt = (v) => pad.t + (1 - (v - minY) / spanY) * (H - pad.t - pad.b);

  const pathD = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.close).toFixed(1)}`)
    .join(' ');

  let bandRect = '';
  if (summary.mode === 'clmm') {
    const yTop = Math.max(pad.t, yAt(summary.pUpper));
    const yBot = Math.min(H - pad.b, yAt(summary.pLower));
    bandRect = `
      <rect x="${pad.l}" y="${yTop.toFixed(1)}" width="${W - pad.l - pad.r}" height="${Math.max(2, yBot - yTop).toFixed(1)}" fill="rgba(34,197,94,0.12)" />
      <line x1="${pad.l}" y1="${yTop.toFixed(1)}" x2="${W - pad.r}" y2="${yTop.toFixed(1)}" stroke="#22c55e" stroke-dasharray="4 4" stroke-width="1" />
      <line x1="${pad.l}" y1="${yBot.toFixed(1)}" x2="${W - pad.r}" y2="${yBot.toFixed(1)}" stroke="#22c55e" stroke-dasharray="4 4" stroke-width="1" />
    `;
  }

  const ticks = [maxY, (maxY + minY) / 2, minY]
    .map((v) => {
      const y = yAt(v).toFixed(1);
      return `<line x1="${pad.l}" y1="${y}" x2="${W - pad.r}" y2="${y}" stroke="#1e293b" stroke-width="1" />
              <text x="${pad.l - 6}" y="${Number(y) + 4}" text-anchor="end" fill="#8b9bb0" font-size="10" font-family="monospace">$${v < 1 ? v.toFixed(4) : v.toFixed(2)}</text>`;
    })
    .join('');

  el.priceChartWrap.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}">
      ${ticks}
      ${bandRect}
      <path d="${pathD}" fill="none" stroke="#38bdf8" stroke-width="2.2" />
      <text x="${pad.l}" y="${H - 6}" fill="#8b9bb0" font-size="10" font-family="monospace">${points[0].dateIso}</text>
      <text x="${W - pad.r}" y="${H - 6}" text-anchor="end" fill="#8b9bb0" font-size="10" font-family="monospace">${points[points.length - 1].dateIso}</text>
    </svg>
  `;
}

function renderEquityChart(points) {
  const W = 760;
  const H = 220;
  const pad = { l: 58, r: 16, t: 14, b: 26 };
  const vals = points.flatMap((p) => [p.hodlValueUsd, p.netConservativeUsd, p.netActiveUsd]);
  const minY = Math.min(...vals) * 0.98;
  const maxY = Math.max(...vals) * 1.02;
  const spanY = Math.max(1e-9, maxY - minY);
  const xAt = (i) => pad.l + (i / Math.max(1, points.length - 1)) * (W - pad.l - pad.r);
  const yAt = (v) => pad.t + (1 - (v - minY) / spanY) * (H - pad.t - pad.b);

  const makePath = (getter) =>
    points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(getter(p)).toFixed(1)}`).join(' ');

  const ticks = [maxY, (maxY + minY) / 2, minY]
    .map((v) => {
      const y = yAt(v).toFixed(1);
      return `<line x1="${pad.l}" y1="${y}" x2="${W - pad.r}" y2="${y}" stroke="#1e293b" stroke-width="1" />
              <text x="${pad.l - 6}" y="${Number(y) + 4}" text-anchor="end" fill="#8b9bb0" font-size="10" font-family="monospace">$${v.toFixed(0)}</text>`;
    })
    .join('');

  el.equityChartWrap.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}">
      ${ticks}
      <path d="${makePath((p) => p.hodlValueUsd)}" fill="none" stroke="#94a3b8" stroke-dasharray="5 3" stroke-width="1.8" />
      <path d="${makePath((p) => p.netConservativeUsd)}" fill="none" stroke="#f59e0b" stroke-width="2" />
      <path d="${makePath((p) => p.netActiveUsd)}" fill="none" stroke="#22c55e" stroke-width="2.2" />
      <text x="${pad.l}" y="${H - 6}" fill="#8b9bb0" font-size="10" font-family="monospace">${points[0].dateIso}</text>
      <text x="${W - pad.r}" y="${H - 6}" text-anchor="end" fill="#8b9bb0" font-size="10" font-family="monospace">${points[points.length - 1].dateIso}</text>
    </svg>
  `;
}

async function selectPoolAndSimulate(pool) {
  state.selectedPool = pool;
  el.selectedPoolTag.textContent = `${pool.name} (${pool.dexId})`;
  el.feeInput.value = (pool.feeRate * 100).toFixed(2);
  renderPoolsTable();
  const [timeframe, limit] = el.lookbackSelect.value.split(':');
  setStatus(`Fetching ${limit} ${timeframe} OHLCV candles for ${pool.name} from CoinGecko Onchain...`);
  try {
    const ohlcv = await fetchPoolOhlcv(pool.address, {
      timeframe,
      limit: Number(limit),
      apiKey: state.apiKey,
    });
    state.candles = ohlcv.candles;
    el.dataSourceBadge.textContent =
      ohlcv.source === 'coingecko-pro-onchain' ? 'CoinGecko Pro Onchain' : 'CoinGecko Onchain Public';
    runSimulation(false);
    setStatus(`Simulated ${pool.name} across ${state.candles.length} live CoinGecko candles.`);
  } catch (err) {
    setStatus(`Error loading OHLCV: ${err.message}`);
  }
}

async function loadPoolsByLookup(address, type) {
  setStatus(`Querying CoinGecko Onchain pools & verifying Solana RPC ownership for ${address}...`);
  try {
    let rawPools = [];
    if (type === 'pool') {
      const detail = await fetchPoolDetail(address, { apiKey: state.apiKey });
      rawPools = [detail];
    } else {
      const res = await fetchTokenPools(address, { apiKey: state.apiKey });
      rawPools = res.pools.slice(0, 6);
    }

    if (rawPools.length === 0) {
      setStatus('No Solana pools returned for this address.');
      return;
    }

    const enriched = await Promise.all(
      rawPools.map(async (p) => {
        const rpc = await verifySolanaPoolOnChain(p.address);
        const merged = {
          ...p,
          onChainVerified: rpc.verified,
          onChainOwner: rpc.owner,
          feeRate: inferPoolFeeRate(p.dexId, p.name, rpc.owner),
        };
        return { ...merged, risk: classifyPoolRisk(merged, []) };
      })
    );

    state.pools = enriched;
    const defaultPick = enriched.find((p) => p.risk.status !== 'warning') || enriched[0];
    await selectPoolAndSimulate(defaultPick);
  } catch (err) {
    setStatus(`Lookup failed: ${err.message}`);
  }
}

function downloadTextFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// Event bindings
if (state.apiKey) {
  el.cgKeyInput.value = state.apiKey;
  el.dataSourceBadge.textContent = 'CoinGecko Pro Key Armed';
}

el.saveKeyBtn.addEventListener('click', () => {
  state.apiKey = el.cgKeyInput.value.trim();
  if (state.apiKey) {
    sessionStorage.setItem('cg_pro_key', state.apiKey);
    el.dataSourceBadge.textContent = 'CoinGecko Pro Key Armed';
  } else {
    sessionStorage.removeItem('cg_pro_key');
    el.dataSourceBadge.textContent = 'CoinGecko Onchain Public';
  }
  loadPoolsByLookup(el.addressInput.value.trim(), el.lookupType.value);
});

document.querySelectorAll('.presets .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.presets .chip').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    el.lookupType.value = 'mint';
    el.addressInput.value = btn.dataset.mint;
    loadPoolsByLookup(btn.dataset.mint, 'mint');
  });
});

el.lookupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  loadPoolsByLookup(el.addressInput.value.trim(), el.lookupType.value);
});

document.querySelectorAll('#modeToggle .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#modeToggle .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.mode = btn.dataset.mode;
    el.rangePresetGroup.style.display = state.mode === 'v2' ? 'none' : 'flex';
    runSimulation(false);
  });
});

document.querySelectorAll('.rchip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.rchip').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.rangePct = Number(btn.dataset.pct);
    runSimulation(false);
  });
});

el.runSimBtn.addEventListener('click', () => runSimulation(true));
el.lookbackSelect.addEventListener('change', () => {
  if (state.selectedPool) selectPoolAndSimulate(state.selectedPool);
});

el.exportJsonBtn.addEventListener('click', () => {
  if (!state.lastSimulation) return;
  downloadTextFile(
    `solpool-${state.selectedPool.address.slice(0, 8)}.json`,
    JSON.stringify(state.lastSimulation, null, 2),
    'application/json'
  );
});

el.exportCsvBtn.addEventListener('click', () => {
  if (!state.lastSimulation) return;
  const rows = [
    'date,close,high,low,volume_usd,in_range_frac,hodl_usd,lp_ex_fees_usd,il_usd,fees_conserv_usd,net_conserv_usd,net_active_usd',
    ...state.lastSimulation.points.map((p) =>
      [
        p.dateIso,
        p.close.toFixed(6),
        p.high.toFixed(6),
        p.low.toFixed(6),
        p.volumeUsd.toFixed(2),
        p.inRangeFrac.toFixed(4),
        p.hodlValueUsd.toFixed(2),
        p.lpPositionUsd.toFixed(2),
        p.ilUsd.toFixed(2),
        p.cumFeesConservative.toFixed(2),
        p.netConservativeUsd.toFixed(2),
        p.netActiveUsd.toFixed(2),
      ].join(',')
    ),
  ];
  downloadTextFile(`solpool-${state.selectedPool.address.slice(0, 8)}.csv`, rows.join('\n'), 'text/csv');
});

el.copyCliBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(el.cliCommand.textContent);
    el.copyCliBtn.textContent = 'Copied!';
    setTimeout(() => (el.copyCliBtn.textContent = 'Copy'), 1500);
  } catch {
    el.copyCliBtn.textContent = 'Select manually';
  }
});

// Boot with curated SOL mint lookup
loadPoolsByLookup(SOLANA_PRESETS[0].mint, 'mint');
