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
                 format variety & domain entropy
        │
        ▼
Swipeable Feed + Live Pipeline Inspector + Local Elo Telemetry
```

## Gameplay and reliability improvements

- **Signal Grid now shows the shortest solution length.** Both engines run breadth-first search from the all-lit board and cache reachable states for each grid size. The verifier rejects malformed boards, unreachable states and incorrect par values. In Play, select **Hint** for the next row and column from your current position. Par is a target, and you can continue after exceeding it.
- **One score per card per batch.** Returning to a completed card restores the result, including after a tab switch. Reviewing it leaves XP, Elo, streaks and answer history unchanged. A new batch starts a new scoring session.
- **Fresh cards first.** The web scheduler changes formats when another eligible format is available. If unseen cards run out, it fills remaining slots with previously seen cards and reports this in the Engine tab.
- **Reliable fallback.** Seed cards stay available even when a large AI batch fails validation. Each live stage has a 12-second timeout. Starting a new feed cancels the previous request so late responses cannot replace newer choices.
- **Stricter input checks.** Both engines reject malformed text and suspicious instructions in ordering items. The browser accepts only HTTPS source links. See the key-handling changes below.
- **Automated checks.** The Pages workflow runs Python and web engine tests before building. Web tests use a simulated provider response and require no API key.

## Offline evaluation

The Python harness uses independent random streams for interest selection, the baseline and the adaptive pipeline. This keeps the baseline stable when the pipeline changes. The figures below come from a fresh run with this methodology. Compare the two columns within this run. The browser has separate scheduling and live-provider logic.

Reproduce locally with `python eval/run_eval.py` (outputs saved to [`eval/results.json`](eval/results.json) and rendered live in the app's **Evals** tab).

### 1. Feed Quality Ablation (`150 × 10-card sessions = 1,500 impressions`)

| Metric | Baseline v1 (Naive Random) | SparkDeck v2 (Pipeline) |
|---|---:|---:|
| Duplicate pair rate (Jaccard ≥ 0.55) | `3.39%` | **`0.00%`** |
| Format streak violations / session | `2.56` | **`0.00`** |
| Topic diversity (norm. Shannon entropy) | `0.922` | **`0.991`** |
| Elo flow-zone hit rate (`P ∈ [0.55, 0.82]`) | `39.7%` | **`64.5%`** |
| Seed corpus strict verifier pass | `120/120` | **`120/120`** |

### 2. Online Elo Adaptation (`60 simulated learners × 25 turns`)

- Random difficulty flow-zone hit rate: **`36.1%`**
- Online Elo-adaptive flow-zone hit rate: **`47.3%`** (`+11.2 pts`)

### 3. Verifier / Critic Gate (`80 defect/injection fixtures + 20 clean controls`)

- **TP: 80 | FP: 0 | TN: 20 | FN: 0** (`100.0%` precision / `100.0%` recall on deterministic fixture classes: answer leaks, option-length bias, duplicate options, trivial placeholders, missing sources, schema errors, verbosity, and prompt-injection/XSS payloads)
- Auto-repair zero-width Unicode strip test: **`5/5`**

### 4. Pipeline Latency (`200 timed 10-card verified feeds`)

- **P50: `6.110 ms`** | **P95: `10.581 ms`** | **P99: `14.958 ms`** | Mean: `6.400 ms`
- Timings depend on the machine and load. In the Python harness, pre-tokenizing card fingerprints to `frozenset` once per card eliminated repeated regex tokenization in the O(n²) Jaccard dedup loop.

> **Provenance & Limitations:** The offline benchmark measures deterministic corpus/pipeline behavior and labelled defect fixtures — **no synthetic LLM accuracy numbers are claimed**. Heuristic checks catch structural, bias, leak, dedup, and injection bugs but cannot verify real-world factual truth without external grounding. Use `python eval/run_llm_eval.py --provider gemini|groq|openai --topic "..."` with your own API key to evaluate live LLM outputs through the Python verifier.

## Run Locally

```bash
# Python engine tests & reproducible benchmarks
python -m pip install pytest
python -m pytest -v
python eval/run_eval.py

# Web app (Node.js 22)
cd web
npm ci
npm test
npm run build
npm run dev
```

## Security (BYOK)

The Engine tab holds your API key in memory. Reloading the page or changing providers clears it. On startup the app ignores any legacy saved key and rewrites settings without it. Preferences and play history still use browser local storage.

When you generate a live batch, your browser sends the key in a request header directly to the selected provider, along with the topic, Elo and any recent prompts used to avoid repetition. A custom topic may also go to Wikipedia when that option is enabled and no live drafts are available. Leave the key blank and disable Wikipedia to use local content only.
