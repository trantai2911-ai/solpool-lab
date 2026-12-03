# SolPool Lab — Solana LP Position Planner & Fee-vs-IL Simulator

> **Built fresh on December 3, 2026** for the **Long Tail: Trading & Financial Markets with CoinGecko Data** Solana Hackathon (`$27,310` track · `$3,000 USDC` 1st).

**Live App:** https://trantai2911-ai.github.io/solpool-lab/  
**Track Lens:** *"Are the numbers right, and is the risk visible?"*

---

## What SolPool Lab Solves

DEX frontends advertise misleading 24h Fee APR snapshots while hiding:
1. **Impermanent Loss (`IL`) vs HODL** during directional Solana drawdowns or rallies.
2. **Out-of-range silent decay** in Concentrated Liquidity (`Orca Whirlpool`, `Raydium CLMM`, `Meteora DLMM`).
3. **Spoofed / inflated TVL & young pools** (e.g., pools showing `$2B+` TVL with `< 0.5%` daily turnover that break naive APR math).

SolPool Lab pairs **live CoinGecko Onchain DEX pools & historical OHLCV** with **direct Solana Mainnet RPC (`getAccountInfo`) program verification** so LPs see exact downside vs fee yield across both a zero-dependency web simulator and a reproducible Node.js CLI.

---

## Mathematical Model (Exact Equations Used in `src/math.mjs`)

1. **Concentrated Liquidity (`CLMM`) Deposit & Value:**
   - Given initial capital $V_0$, spot price $P_0$, and bounds $[P_a, P_b]$ ($P_a < P_0 < P_b$):
     $$L = \frac{V_0}{2\sqrt{P_0} - \frac{P_0}{\sqrt{P_b}} - \sqrt{P_a}}$$
   - Reserves at any price $P$:
     - $P \le P_a$: $x = L(\frac{1}{\sqrt{P_a}} - \frac{1}{\sqrt{P_b}}),\; y = 0,\; V(P) = xP$
     - $P \ge P_b$: $x = 0,\; y = L(\sqrt{P_b} - \sqrt{P_a}),\; V(P) = y$
     - $P_a < P < P_b$: $x = L(\frac{1}{\sqrt{P}} - \frac{1}{\sqrt{P_b}}),\; y = L(\sqrt{P} - \sqrt{P_a}),\; V(P) = xP + y$
   - Capital efficiency multiplier relative to full-range CPMM:
     $$M = \frac{1}{1 - \sqrt{P_a / P_b}}$$

2. **Impermanent Loss Invariant:**
   $$IL(P) = V_{\text{LP, ex-fees}}(P) - (x_0 P + y_0) \le 0$$

3. **Fee Accrual Bounds (Shown Side-by-Side):**
   - **Conservative Fee Baseline:** $\Delta F_t = \text{Volume}_t \cdot f \cdot \frac{V_0}{\text{TVL} + V_0} \cdot \text{Overlap}([L_t, H_t], [P_a, P_b])$
   - **Active-Range Estimate:** Scales in-range accrual by $\min(4.0, M)$, with all assumptions printed inline.

4. **On-Chain Solana Program & Pool Hygiene Check (`src/coingecko.mjs`):**
   - Calls `https://api.mainnet-beta.solana.com` `getAccountInfo` (`dataSlice: 0`) to confirm actual on-chain program ownership (`Orca Whirlpool`, `Raydium CLMM`, `Raydium AMM v4`, `Meteora DLMM`).
   - Flags `TVL_ANOMALY` (`TVL > $500M` & turnover `< 0.5%`), `THIN_LIQUIDITY` (`< $25K`), and `YOUNG_POOL` (`< 7d` candles).

---

## Quickstart (CLI & Unit Tests — Zero Dependencies, Node 18+)

```bash
git clone https://github.com/trantai2911-ai/solpool-lab.git
cd solpool-lab

# Run all 6 math, anomaly & live Orca SOL/USDC integration tests
npm test

# Backtest Orca SOL/USDC CLMM (±15% range, $1,000 capital, 30 days)
node cli/solpool.mjs --pool Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE --capital 1000 --range 15 --days 30

# Compare all top DEX pools for a Solana token mint (e.g., JUP) and simulate best healthy pool
node cli/solpool.mjs --mint JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --capital 1000 --range 15 --days 30
```

### Optional CoinGecko Analyst / Pro API Key
Both the Web UI (stored in browser `sessionStorage` only) and the CLI (`COINGECKO_PRO_API_KEY=...`) support CoinGecko Pro Onchain endpoints (`pro-api.coingecko.com/api/v3/onchain/...`) while defaulting cleanly to CoinGecko Onchain public endpoints so judges can test immediately with zero configuration.

---

## License
MIT
