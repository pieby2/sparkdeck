"""Optional live LLM evaluation harness (BYOK — Gemini / Groq / OpenAI-compatible).

Runs the exact same SparkDeck critic/verifier gate, dedup, and latency metrics on
live LLM-generated cards so real model quality & token latency can be measured directly.

Examples:
    set GEMINI_API_KEY=...
    python eval/run_llm_eval.py --provider gemini --topic "ISRO space missions" --count 8

    set GROQ_API_KEY=...
    python eval/run_llm_eval.py --provider groq --topic "IPL cricket" --count 8
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine.pipeline import compute_feed_metrics, deduplicate_cards, verify_and_repair_card  # noqa: E402

SYSTEM_PROMPT = """Return ONLY valid JSON: {"cards": [...]}.
Generate interactive micro-games for mobile users.
Allowed formats:
1) {"id": str, "domain": str, "format": "trivia", "difficulty": 1000..1450, "prompt": str, "options": [4 short balanced strings], "answerIndex": 0..3, "explanation": str, "source": str}
2) {"id": str, "domain": str, "format": "myth_fact", "difficulty": 1000..1450, "prompt": str, "isFact": bool, "explanation": str, "source": str}
3) {"id": str, "domain": str, "format": "scramble", "difficulty": 1000..1450, "prompt": str, "answer": "ALPHA_ONLY_4_TO_14", "hint": str, "explanation": str, "source": str}
4) {"id": str, "domain": str, "format": "order", "difficulty": 1000..1450, "prompt": str, "items": [4 strings in TRUE order], "explanation": str, "source": str}
Keep prompts <= 160 chars, never leak answers inside prompts, balance MCQ option lengths, and cite real verifiable sources."""


def call_provider(provider: str, topic: str, count: int) -> str:
    user_prompt = f"Generate {count} diverse, factually accurate cards about: {topic}. Mix all 4 formats."
    if provider == "gemini":
        key = os.environ.get("GEMINI_API_KEY")
        if not key:
            raise SystemExit("GEMINI_API_KEY is not set.")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={key}"
        body = {
            "contents": [{"parts": [{"text": f"{SYSTEM_PROMPT}\n\n{user_prompt}"}]}],
            "generationConfig": {"responseMimeType": "application/json", "temperature": 0.4},
        }
        req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = json.loads(resp.read().decode())
        return data["candidates"][0]["content"]["parts"][0]["text"]

    if provider in ("groq", "openai"):
        env_key = "GROQ_API_KEY" if provider == "groq" else "OPENAI_API_KEY"
        key = os.environ.get(env_key)
        if not key:
            raise SystemExit(f"{env_key} is not set.")
        url = (
            "https://api.groq.com/openai/v1/chat/completions"
            if provider == "groq"
            else "https://api.openai.com/v1/chat/completions"
        )
        model = "llama-3.3-70b-versatile" if provider == "groq" else "gpt-4o-mini"
        body = {
            "model": model,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.4,
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
        )
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = json.loads(resp.read().decode())
        return data["choices"][0]["message"]["content"]

    raise SystemExit(f"Unsupported provider: {provider}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--provider", choices=["gemini", "groq", "openai"], required=True)
    parser.add_argument("--topic", required=True)
    parser.add_argument("--count", type=int, default=8)
    args = parser.parse_args()

    t0 = time.perf_counter()
    raw = call_provider(args.provider, args.topic, args.count)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    parsed = json.loads(raw)
    cards: List[Dict[str, Any]] = parsed.get("cards", [])
    raw_metrics = compute_feed_metrics(cards, user_elo=1200)

    accepted = []
    rejected = []
    for c in cards:
        vr = verify_and_repair_card(c, require_source=True, allow_repair=True)
        if vr.passed:
            accepted.append(vr.card)
        else:
            rejected.append({"id": c.get("id"), "reasons": vr.reasons})

    deduped, dropped = deduplicate_cards(accepted)
    out = {
        "provider": args.provider,
        "topic": args.topic,
        "latency_ms": round(elapsed_ms, 1),
        "raw_count": len(cards),
        "raw_metrics": raw_metrics,
        "accepted_count": len(accepted),
        "rejected": rejected,
        "dedup_dropped": dropped,
        "final_metrics": compute_feed_metrics(deduped, user_elo=1200),
    }
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
