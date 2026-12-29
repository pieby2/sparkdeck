# SparkDeck — AI Content Engine (Interests → Games, Puzzles & Trivia)

**Live Demo:** https://pieby2.github.io/sparkdeck/

A mobile-first, swipeable content engine built specifically as a prototype for **dubdub's AI Engineer Intern** role. Pick any mix of interests (or type a custom niche topic like `"Formula 1"`, `"ISRO Chandrayaan"`, or `"90s Bollywood"`), and SparkDeck runs a **4-stage Plan → Generate → Verify/Repair → Adaptive Rank** pipeline to turn those interests into **5 distinct interactive formats**:

1. **Rapid Trivia** (MCQ with balanced distractors, keyboard `1-4`, source badge)
2. **Myth or Fact?** (pointer-drag left/right swipe card with live tilt & stamp overlay)
3. **Cipher Scramble** (tappable shuffled letter tiles + hint toggle)
4. **Order-It** (chronology / scale ranking puzzle)
5. **Signal Grid** (procedural, guaranteed-solvable 3×3 / 4×4 toggle puzzle scaled by Elo)

## Architecture

```text
User Interests + Custom Topic + Live Elo + Seen History
        │
        ▼
[01 Plan]        Target difficulty band (P ≈ 0.68), avoid-list, format mix
        │
        ▼
[02 Generate]    Instant Seed Corpus + Procedural BFS Grids
                 + Live Wikipedia Grounding (zero-key custom topics)
                 + Optional BYOK LLM (Gemini 2.5 Flash / Groq / OpenAI)
        │
        ▼
[03 Verify]      Strict JSON schema gate · answer-leak detector ·
                 option-length bias check · prompt-injection/XSS scrubber ·
                 zero-width Unicode auto-repair · token-Jaccard dedup (0.55)
        │
        ▼
[04 Adaptive]    Greedy scheduler balancing Elo flow-zone fit,
                 zero back-to-back format repeats & domain entropy
        │
        ▼
Swipeable Feed + Live Pipeline Inspector + Local Elo Telemetry
```

## What Improved & How It Was Measured

Reproduce locally with `python eval/run_eval.py` (outputs saved to [`eval/results.json`](eval/results.json) and rendered live in the app's **Evals** tab).

### 1. Feed Quality Ablation (`150 × 10-card sessions = 1,500 impressions`)

| Metric | Baseline v1 (Naive Random) | SparkDeck v2 (Pipeline) |
|---|---:|---:|
| Duplicate pair rate (Jaccard ≥ 0.55) | `2.99%` | **`0.00%`** |
| Format streak violations / session | `2.09` | **`0.00`** |
| Topic diversity (norm. Shannon entropy) | `0.916` | **`0.990`** |
| Elo flow-zone hit rate (`P ∈ [0.55, 0.82]`) | `40.5%` | **`65.1%`** |
| Seed corpus strict verifier pass | `120/120` | **`120/120`** |

### 2. Online Elo Adaptation (`60 simulated learners × 25 turns`)

- Random difficulty flow-zone hit rate: **`36.1%`**
- Online Elo-adaptive flow-zone hit rate: **`47.3%`** (`+11.2 pts`)

### 3. Verifier / Critic Gate (`80 defect/injection fixtures + 20 clean controls`)

- **TP: 80 | FP: 0 | TN: 20 | FN: 0** (`100.0%` precision / `100.0%` recall on deterministic fixture classes: answer leaks, option-length bias, duplicate options, trivial placeholders, missing sources, schema errors, verbosity, and prompt-injection/XSS payloads)
- Auto-repair zero-width Unicode strip test: **`5/5`**

### 4. Pipeline Latency (`200 timed 10-card verified feeds`)

- **P50: `5.886 ms`** | **P95: `8.572 ms`** | **P99: `9.801 ms`** | Mean: `6.220 ms`
- After profiling the initial Python harness, pre-tokenizing card fingerprints to `frozenset` once per card eliminated repeated regex tokenization in the O(n²) Jaccard dedup loop.

> **Provenance & Limitations:** The offline benchmark measures deterministic corpus/pipeline behavior and labelled defect fixtures — **no synthetic LLM accuracy numbers are claimed**. Heuristic checks catch structural, bias, leak, dedup, and injection bugs but cannot verify real-world factual truth without external grounding. Use `python eval/run_llm_eval.py --provider gemini|groq|openai --topic "..."` with your own API key to evaluate live LLM outputs through the exact same gate.

## Run Locally

```bash
# Python engine tests & reproducible benchmarks
python -m pytest -v
python eval/run_eval.py

# Web app
cd web
npm install
npm run dev
```

## Security (BYOK)

API keys entered in the **Engine** tab are stored strictly in browser `localStorage` and called directly from the client — zero keys are bundled or sent to any backend server.
