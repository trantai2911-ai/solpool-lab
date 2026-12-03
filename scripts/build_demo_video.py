#!/usr/bin/env python3
"""
Generate a crisp < 95s 1920x1080 narrated demo video (`demo/solpool-demo-16x9.mp4`)
for SolPool Lab (Long Tail: Trading & Financial Markets with CoinGecko Data).
Uses headless Chrome HTML->PNG + edge-tts + bundled ffmpeg-static (100% faceless).
"""

import asyncio
import html
import re
import shutil
import subprocess
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
DEMO_DIR = ROOT / "demo"
FRAMES_DIR = DEMO_DIR / "frames"
BUNDLED_FFMPEG = Path(r"D:\Projects\taihuteu-tiktok-studio\node_modules\ffmpeg-static\ffmpeg.exe")
CHROME_BIN = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

SLIDES = [
    {
        "title": "SolPool Lab",
        "subtitle": "Solana LP Position Planner & Fee-vs-IL Simulator",
        "bullets": [
            "Built fresh Dec 3, 2026 for Long Tail: Trading & Financial Markets ($0, MIT)",
            "Cross-DEX Pool Comparison across Orca Whirlpool, Raydium CLMM & Meteora DLMM",
            "Exact Concentrated Liquidity (CLMM) vs Full-Range (v2) Backtesting Engine",
            "Live CoinGecko Onchain OHLCV + Direct Solana Mainnet RPC Program Verification",
            "Shows both Conservative & Active Fee Estimates alongside Honest Impermanent Loss",
        ],
        "badge": "LIVE APP · trantai2911-ai.github.io/solpool-lab",
        "accent": "#38bdf8",
    },
    {
        "title": "Why DEX LPs Lose Money Behind Fake 24h APRs",
        "subtitle": "Track lens: Are the numbers right, and is the risk visible?",
        "bullets": [
            "Blind Spot 1 — 24h Fee APR ignores Impermanent Loss during directional trends",
            "Blind Spot 2 — Out-of-range CLMM bounds stop earning fees silently",
            "Blind Spot 3 — Inflated TVL traps (e.g., $2.07B reported TVL vs 0.1% daily turnover)",
            "Blind Spot 4 — Comparing Active concentrated fees against HODL without bounds",
            "SolPool Lab flags anomalies first and backtests exact piecewise V(P) candle by candle.",
        ],
        "badge": "PROBLEM & POOL HYGIENE SCREENER",
        "accent": "#f59e0b",
    },
    {
        "title": "Exact CLMM Math & Solana On-Chain Architecture",
        "subtitle": "Zero-dependency ES Module running in Browser UI, Node CLI & Tests",
        "bullets": [
            "Exact CLMM Liquidity: L = V0 / (2*sqrt(P0) - P0/sqrt(Pb) - sqrt(Pa))",
            "Continuous Piecewise Value V(P) & IL(P) = LP_ex_fees(P) - (x0*P + y0) <= 0",
            "CoinGecko Onchain API (Pro Analyst Key + Public Fallback) -> 30d/60d OHLCV",
            "Solana Mainnet RPC getAccountInfo -> verifies Orca / Raydium / Meteora owners",
            "6/6 Automated Unit & Live Orca SOL/USDC Integration Tests Passing (`npm test`)",
        ],
        "badge": "QUANT ENGINE · ZERO MOCK DATA",
        "accent": "#a78bfa",
    },
    {
        "title": "Live Backtest 1: Orca SOL/USDC (30d, ±15% Range)",
        "subtitle": "Pool Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE · Verified Orca Whirlpool",
        "bullets": [
            "Hygiene Check: Caught $2.07B MONERO/SOL TVL_ANOMALY; selected healthy SOL/USDC ($17.4M TVL)",
            "SOL moved $95.59 -> $65.46 (below $81.25 lower bound -> Time In Range: 27.2%)",
            "Exact Impermanent Loss: -$137.96 (-16.16%) | HODL End: $853.81",
            "Fees Earned: $15.05 Conservative (18.9% APR) | $60.20 Active (75.8% APR)",
            "Net vs HODL: -$122.91 Conservative / -$77.75 Active -> Risk surfaced clearly!",
        ],
        "badge": "HONEST RISK VISIBILITY (SOL/USDC)",
        "accent": "#f87171",
    },
    {
        "title": "Live Backtest 2: Meteora DLMM JUP/SOL (30d, ±15% Range)",
        "subtitle": "Pool C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg · Verified Meteora DLMM",
        "bullets": [
            "High Volume Density: $1.49M TVL with $1.08M 24h Volume -> 72% daily turnover",
            "Range [$0.2214 – $0.2995] stayed 92.2% In Range across 30 days ($0.2604 -> $0.2156)",
            "Fee Yield: $47.56 Conservative (59.9% APR) | $190.24 Active (239.4% APR)",
            "Net Result vs HODL: -$7.09 Conservative vs +$135.60 Active Density Alpha",
            "Run live at trantai2911-ai.github.io/solpool-lab or `node cli/solpool.mjs`!",
        ],
        "badge": "OPEN-SOURCE MIT · LIVE ON GITHUB PAGES",
        "accent": "#22c55e",
    },
]

NARRATION = (
    "Meet SolPool Lab, a Solana LP position planner and fee-versus-impermanent-loss simulator built for the Long Tail Trading and Financial Markets track. "
    "DEX dashboards show seductive 24-hour APR numbers while hiding three real risks: impermanent loss against simply holding, silent zero-fee decay outside tight concentrated liquidity ranges, and inflated TVL traps. "
    "SolPool Lab connects CoinGecko Onchain pool and OHLCV data directly with Solana mainnet JSON-RPC getAccountInfo checks to verify Orca Whirlpool, Raydium CLMM, and Meteora DLMM program ownership. "
    "Before simulating any pair, it flags suspicious pools like a two-billion-dollar TVL pair with almost zero turnover and routes you to verified healthy pools. "
    "On Orca SOL-USDC over the past 30 days with a plus-or-minus 15 percent range, SOL fell from 95.59 to 65.46 dollars, keeping the position in range only 27.2 percent of the time. SolPool Lab shows both the exact minus 16.16 percent impermanent loss and conservative versus active fee totals honestly against HODL. "
    "Contrast that with Meteora DLMM JUP-SOL at 92.2 percent time in range, generating up to 190 dollars in active fees on a thousand-dollar deposit and positive alpha over HODL. "
    "Both the zero-dependency web app on GitHub Pages and the reproducible Node CLI pass all unit and live integration tests under MIT."
)


def render_slide_html(slide: dict, idx: int, total: int) -> str:
    items = "\n".join(f"<li>{html.escape(b)}</li>" for b in slide["bullets"])
    accent = slide["accent"]
    return f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
body {{
  width: 1920px; height: 1080px; overflow: hidden;
  background: radial-gradient(circle at 85% 15%, rgba(56,189,248,0.18), transparent 45%), #080d14;
  color: #e6edf3; font-family: "Segoe UI", Inter, Roboto, sans-serif;
  padding: 58px; display: flex; align-items: stretch;
}}
.frame {{
  flex: 1; background: #0f1724; border: 2px solid #233245; border-radius: 26px;
  border-top: 10px solid {accent}; padding: 52px 66px;
  display: flex; flex-direction: column; justify-content: space-between;
}}
.badge {{
  display: inline-block; padding: 9px 20px; border-radius: 999px; font-size: 21px; font-weight: 700;
  background: #162133; border: 2px solid {accent}; color: {accent}; letter-spacing: 0.04em;
}}
h1 {{ font-size: 58px; line-height: 1.15; margin-top: 22px; letter-spacing: -0.02em; }}
.sub {{ font-size: 29px; color: #8b9bb0; margin-top: 10px; padding-bottom: 22px; border-bottom: 2px solid #233245; }}
ul {{ list-style: none; margin-top: 26px; display: grid; gap: 18px; }}
li {{
  font-size: 28px; line-height: 1.32; background: #162133; border-left: 6px solid {accent};
  padding: 16px 22px; border-radius: 12px; color: #e2e8f0;
}}
.foot {{ display: flex; justify-content: space-between; align-items: center; font-size: 22px; color: #8b9bb0; margin-top: 20px; }}
.page {{ color: {accent}; font-weight: 800; }}
</style></head><body>
<div class="frame">
  <div>
    <span class="badge">{html.escape(slide["badge"])}</span>
    <h1>{html.escape(slide["title"])}</h1>
    <div class="sub">{html.escape(slide["subtitle"])}</div>
    <ul>{items}</ul>
  </div>
  <div class="foot">
    <span>https://trantai2911-ai.github.io/solpool-lab/ &nbsp;|&nbsp; CoinGecko Onchain API + Solana RPC</span>
    <span class="page">{idx} / {total}</span>
  </div>
</div>
</body></html>"""


def probe_duration(ffmpeg_bin: str, media_path: Path) -> float:
    res = subprocess.run([ffmpeg_bin, "-i", str(media_path)], capture_output=True, text=True)
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", res.stderr or "")
    if not m:
        return 0.0
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


async def _try_edge_tts_once(mp3_path: Path, voice: str) -> int:
    comm = edge_tts.Communicate(NARRATION, voice=voice, rate="+4%")
    got_bytes = 0
    with open(mp3_path, "wb") as f:
        async for chunk in comm.stream():
            if chunk.get("type") == "audio":
                data = chunk["data"]
                got_bytes += len(data)
                f.write(data)
    return got_bytes


async def synth_audio(mp3_path: Path, ffmpeg_bin: str) -> None:
    voices = ["en-US-AndrewMultilingualNeural", "en-US-GuyNeural", "en-US-AriaNeural"]
    for i in range(2):
        voice = voices[i % len(voices)]
        try:
            got_bytes = await asyncio.wait_for(_try_edge_tts_once(mp3_path, voice), timeout=15.0)
            if got_bytes > 10_000:
                print(f"[TTS OK] edge-tts ({voice}) -> {got_bytes} bytes")
                return
        except Exception as exc:
            print(f"[TTS WARN] edge-tts {voice} attempt {i+1} failed: {exc}")
            await asyncio.sleep(1.0)

    # Reliable offline fallback via Windows SAPI5 SpeechSynthesizer
    wav_path = mp3_path.with_suffix(".wav")
    ps_script = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "$s.SelectVoiceByHints('NotSet', 'NotSet', 0, [System.Globalization.CultureInfo]::GetCultureInfo('en-US')); "
        "$s.Rate = 1; "
        f"$s.SetOutputToWaveFile('{str(wav_path).replace(chr(39), chr(39)*2)}'); "
        f"$s.Speak('{NARRATION.replace(chr(39), chr(39)*2)}'); "
        "$s.Dispose();"
    )
    subprocess.run(["powershell", "-NoProfile", "-Command", ps_script], check=True)
    subprocess.run(
        [ffmpeg_bin, "-y", "-i", str(wav_path), "-c:a", "libmp3lame", "-b:a", "192k", str(mp3_path)],
        check=True,
        capture_output=True,
    )
    wav_path.unlink(missing_ok=True)
    print(f"[TTS OK] Windows SAPI5 fallback -> {mp3_path.stat().st_size} bytes")


def main() -> None:
    DEMO_DIR.mkdir(parents=True, exist_ok=True)
    FRAMES_DIR.mkdir(parents=True, exist_ok=True)
    ffmpeg_bin = shutil.which("ffmpeg") or str(BUNDLED_FFMPEG)
    mp3_path = DEMO_DIR / "solpool-narration.mp3"
    out_mp4 = DEMO_DIR / "solpool-demo-16x9.mp4"

    asyncio.run(synth_audio(mp3_path, ffmpeg_bin))
    dur = probe_duration(ffmpeg_bin, mp3_path)
    per_slide = max(4.0, (dur + 1.0) / len(SLIDES))

    concat_txt = FRAMES_DIR / "slides.txt"
    lines = []
    for idx, slide in enumerate(SLIDES, 1):
        html_file = FRAMES_DIR / f"slide_{idx}.html"
        png = FRAMES_DIR / f"slide_{idx}.png"
        html_file.write_text(render_slide_html(slide, idx, len(SLIDES)), encoding="utf-8")
        subprocess.run(
            [
                CHROME_BIN,
                "--headless=new",
                "--disable-gpu",
                "--hide-scrollbars",
                "--window-size=1920,1080",
                f"--screenshot={png}",
                html_file.as_uri(),
            ],
            check=True,
            capture_output=True,
        )
        lines.append(f"file '{png.as_posix()}'")
        lines.append(f"duration {per_slide:.2f}")
    lines.append(f"file '{(FRAMES_DIR / f'slide_{len(SLIDES)}.png').as_posix()}'")
    concat_txt.write_text("\n".join(lines) + "\n", encoding="utf-8")

    subprocess.run(
        [
            ffmpeg_bin, "-y",
            "-f", "concat", "-safe", "0", "-i", str(concat_txt),
            "-i", str(mp3_path),
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "30",
            "-c:a", "aac", "-b:a", "192k",
            "-shortest",
            str(out_mp4),
        ],
        check=True,
        capture_output=True,
        text=True,
    )

    final_dur = probe_duration(ffmpeg_bin, out_mp4)
    print(f"[DEMO VIDEO OK] {out_mp4} ({out_mp4.stat().st_size} bytes, {final_dur:.1f}s)")


if __name__ == "__main__":
    main()
