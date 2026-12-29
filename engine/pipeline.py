"""Four-stage SparkDeck content pipeline: Plan -> Generate -> Verify/Repair -> Rank."""
from __future__ import annotations

import math
import random
from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from .grid import boards_at_par, valid_grid
from .schema import (
    VALID_FORMATS,
    _TRIVIAL_OPTION_PATTERNS,
    card_fingerprint_text,
    has_answer_leak,
    option_length_bias_ratio,
    sanitize_untrusted_text,
    tokenize_content,
)

MAX_PROMPT_CHARS = 180
MAX_EXPLANATION_CHARS = 240
DEFAULT_DEDUP_THRESHOLD = 0.55


@dataclass
class VerificationResult:
    passed: bool
    repaired: bool
    card: Dict[str, Any]
    reasons: List[str] = field(default_factory=list)
    length_ratio: float = 1.0


def verify_and_repair_card(
    raw_card: Dict[str, Any],
    *,
    require_source: bool = True,
    allow_repair: bool = True,
) -> VerificationResult:
    """Critic/verifier gate for generated games, puzzles, and trivia."""
    reasons: List[str] = []
    repaired = False

    if not isinstance(raw_card, dict):
        return VerificationResult(False, False, {}, ["invalid_schema_not_dict"])

    card = dict(raw_card)
    fmt = card.get("format")
    if not isinstance(fmt, str) or fmt not in VALID_FORMATS:
        return VerificationResult(False, False, card, ["invalid_format"])

    # Sanitize core text fields & catch prompt injection
    for field_name in ("prompt", "explanation", "hint", "source"):
        if field_name in card and not isinstance(card[field_name], str):
            return VerificationResult(False, False, card, ["invalid_text_field"])
        if field_name in card:
            cleaned, flags = sanitize_untrusted_text(str(card[field_name]))
            if "prompt_injection_detected" in flags:
                return VerificationResult(False, False, card, ["prompt_injection_detected"])
            if "invisible_unicode_stripped" in flags:
                if allow_repair:
                    card[field_name] = cleaned
                    repaired = True
                else:
                    reasons.append("invisible_unicode_detected")
            else:
                card[field_name] = cleaned

    prompt = card.get("prompt", "")
    if not prompt or len(prompt) < 12:
        reasons.append("prompt_too_short")

    if len(prompt) > MAX_PROMPT_CHARS:
        if allow_repair and len(prompt) <= MAX_PROMPT_CHARS + 60:
            # Repair only mild verbosity at a word boundary
            trimmed = prompt[: MAX_PROMPT_CHARS - 3].rsplit(" ", 1)[0] + "..."
            card["prompt"] = trimmed
            prompt = trimmed
            repaired = True
        else:
            reasons.append("prompt_too_verbose")

    explanation = card.get("explanation", "")
    if not explanation or len(explanation) < 10:
        reasons.append("missing_explanation")
    elif len(explanation) > MAX_EXPLANATION_CHARS:
        if allow_repair:
            card["explanation"] = explanation[: MAX_EXPLANATION_CHARS - 3].rsplit(" ", 1)[0] + "..."
            repaired = True
        else:
            reasons.append("explanation_too_verbose")

    if require_source and not str(card.get("source", "")).strip():
        reasons.append("missing_source_grounding")

    difficulty = card.get("difficulty")
    if not isinstance(difficulty, (int, float)) or not (700 <= difficulty <= 2000):
        if allow_repair and difficulty is None:
            card["difficulty"] = 1200
            repaired = True
        else:
            reasons.append("invalid_difficulty")

    length_ratio = 1.0

    # Format-specific checks
    if fmt == "trivia":
        options = card.get("options")
        idx = card.get("answerIndex")
        if not isinstance(options, list) or len(options) != 4 or not all(isinstance(o, str) for o in options):
            reasons.append("invalid_options_count")
        elif type(idx) is not int or not (0 <= idx < 4):
            reasons.append("invalid_answer_index")
        else:
            cleaned_opts = []
            for o in options:
                co, flags = sanitize_untrusted_text(str(o))
                if "prompt_injection_detected" in flags:
                    return VerificationResult(False, False, card, ["prompt_injection_detected"])
                if not co:
                    reasons.append("empty_option")
                if _TRIVIAL_OPTION_PATTERNS.match(co):
                    reasons.append("trivial_placeholder_option")
                cleaned_opts.append(co)
            card["options"] = cleaned_opts
            if len({o.lower() for o in cleaned_opts}) < 4:
                reasons.append("duplicate_options")
            correct_text = cleaned_opts[idx]
            if has_answer_leak(prompt, correct_text):
                reasons.append("answer_leak_in_prompt")
            length_ratio, is_biased = option_length_bias_ratio(cleaned_opts, idx)
            if is_biased:
                reasons.append("option_length_bias")

    elif fmt == "myth_fact":
        if not isinstance(card.get("isFact"), bool):
            reasons.append("invalid_is_fact_bool")

    elif fmt == "scramble":
        ans_raw = str(card.get("answer", "")).strip()
        ans_clean, flags = sanitize_untrusted_text(ans_raw)
        if "prompt_injection_detected" in flags:
            return VerificationResult(False, False, card, ["prompt_injection_detected"])
        ans_upper = ans_clean.upper()
        if not ans_upper.isalpha() or not (4 <= len(ans_upper) <= 16):
            reasons.append("invalid_scramble_answer")
        else:
            if ans_upper != ans_raw:
                card["answer"] = ans_upper
                repaired = True
            if has_answer_leak(prompt, ans_upper):
                reasons.append("answer_leak_in_prompt")
        if not str(card.get("hint", "")).strip():
            reasons.append("missing_hint")

    elif fmt == "order":
        items = card.get("items")
        if not isinstance(items, list) or len(items) != 4 or not all(isinstance(x, str) for x in items):
            reasons.append("invalid_order_items_count")
        else:
            checked = [sanitize_untrusted_text(x) for x in items]
            if any("prompt_injection_detected" in flags for _, flags in checked):
                reasons.append("prompt_injection_detected")
            cleaned_items = [text for text, _ in checked]
            if any(not x for x in cleaned_items):
                reasons.append("empty_order_item")
            if len({x.lower() for x in cleaned_items}) < 4:
                reasons.append("duplicate_order_items")
            card["items"] = cleaned_items

    elif fmt == "logic_grid":
        size = card.get("gridSize")
        moves = card.get("scrambleMoves")
        if not valid_grid(size, moves, card.get("initialBoard")):
            reasons.append("invalid_logic_grid_spec")

    passed = len(reasons) == 0
    return VerificationResult(passed, repaired, card, reasons, length_ratio)


def make_logic_grid_card(domain: str, user_elo: int, rng: random.Random, idx: int) -> Dict[str, Any]:
    """Generate a guaranteed-solvable toggle puzzle scaled by user Elo."""
    if user_elo < 1120:
        size, moves, diff = 3, 2, 1020
    elif user_elo < 1260:
        size, moves, diff = 3, 3, 1180
    elif user_elo < 1380:
        size, moves, diff = 4, 3, 1320
    else:
        size, moves, diff = 4, 4, 1440

    bits = rng.choice(boards_at_par(size, moves))
    board = [1 - ((bits >> i) & 1) for i in range(size ** 2)]

    return {
        "id": f"lg_{domain}_{idx}",
        "domain": domain,
        "format": "logic_grid",
        "difficulty": diff,
        "gridSize": size,
        "scrambleMoves": moves,
        "initialBoard": board,
        "prompt": f"Activate all {size}x{size} signal nodes in {moves} smart taps or fewer.",
        "explanation": "Every tap flips the tile and its orthogonal neighbors — the target is the shortest solution.",
        "source": "Procedural BFS-Verified Generator",
        "tags": ["logic", "puzzle"],
    }


def expected_success_prob(user_elo: float, card_difficulty: float) -> float:
    """Logistic Elo probability of answering correctly."""
    return 1.0 / (1.0 + 10.0 ** ((card_difficulty - user_elo) / 400.0))


def update_elo(user_elo: float, card_difficulty: float, correct: bool, k: float = 32.0) -> float:
    expected = expected_success_prob(user_elo, card_difficulty)
    actual = 1.0 if correct else 0.0
    return round(user_elo + k * (actual - expected), 1)


def _token_jaccard(sa: frozenset[str], sb: frozenset[str]) -> float:
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)


def deduplicate_cards(
    cards: List[Dict[str, Any]],
    threshold: float = DEFAULT_DEDUP_THRESHOLD,
    seen_ids: Optional[set] = None,
) -> Tuple[List[Dict[str, Any]], int]:
    """Remove exact ID repeats and token-Jaccard near-duplicates (pre-tokenized)."""
    kept: List[Dict[str, Any]] = []
    token_sets: List[frozenset[str]] = []
    dropped = 0
    seen = set(seen_ids or ())

    for card in cards:
        cid = card.get("id")
        if cid in seen:
            dropped += 1
            continue
        ts = frozenset(tokenize_content(card_fingerprint_text(card)))
        if any(_token_jaccard(ts, prev) >= threshold for prev in token_sets):
            dropped += 1
            continue
        kept.append(card)
        token_sets.append(ts)
        if cid is not None:
            seen.add(cid)
    return kept, dropped


def interleave_diverse_feed(
    cards: List[Dict[str, Any]],
    count: int,
    user_elo: float,
    target_prob: float = 0.68,
) -> List[Dict[str, Any]]:
    """Greedy scheduler balancing Elo flow-state fit, format variety, and domain spread."""
    remaining = list(cards)
    selected: List[Dict[str, Any]] = []
    domain_counts: Counter[str] = Counter()
    format_counts: Counter[str] = Counter()

    while remaining and len(selected) < count:
        prev_fmt = selected[-1]["format"] if selected else None
        prev_dom = selected[-1]["domain"] if selected else None

        best_idx = 0
        best_score = -1e9
        for i, c in enumerate(remaining):
            p = expected_success_prob(user_elo, c.get("difficulty", 1200))
            # Prefer target ~68% flow-state success probability
            elo_fit = 1.0 - abs(p - target_prob) * 2.5
            fmt_penalty = 0.85 if c["format"] == prev_fmt else 0.0
            dom_penalty = 0.35 if c["domain"] == prev_dom else 0.0
            spread_bonus = 0.25 / (1 + domain_counts[c["domain"]]) + 0.20 / (1 + format_counts[c["format"]])
            score = elo_fit + spread_bonus - fmt_penalty - dom_penalty
            if score > best_score:
                best_score = score
                best_idx = i

        picked = remaining.pop(best_idx)
        selected.append(picked)
        domain_counts[picked["domain"]] += 1
        format_counts[picked["format"]] += 1

    return selected


def compute_feed_metrics(cards: List[Dict[str, Any]], user_elo: float) -> Dict[str, Any]:
    """Compute intrinsic quality metrics on a generated session feed."""
    if not cards:
        return {
            "count": 0,
            "schema_pass_rate": 0.0,
            "length_bias_rate": 0.0,
            "leak_rate": 0.0,
            "duplicate_pair_rate": 0.0,
            "format_streak_violations": 0,
            "domain_entropy_norm": 0.0,
            "flow_zone_hit_rate": 0.0,
        }

    schema_ok = 0
    biased = 0
    leaks = 0
    flow_hits = 0
    for c in cards:
        vr = verify_and_repair_card(c, require_source=True, allow_repair=False)
        if vr.passed:
            schema_ok += 1
        if "option_length_bias" in vr.reasons:
            biased += 1
        if "answer_leak_in_prompt" in vr.reasons:
            leaks += 1
        p = expected_success_prob(user_elo, c.get("difficulty", 1200))
        if 0.55 <= p <= 0.82:
            flow_hits += 1

    pairs = 0
    dup_pairs = 0
    token_sets = [frozenset(tokenize_content(card_fingerprint_text(c))) for c in cards]
    for i in range(len(token_sets)):
        for j in range(i + 1, len(token_sets)):
            pairs += 1
            if _token_jaccard(token_sets[i], token_sets[j]) >= DEFAULT_DEDUP_THRESHOLD:
                dup_pairs += 1

    streaks = sum(
        1 for i in range(1, len(cards)) if cards[i]["format"] == cards[i - 1]["format"]
    )

    dom_counts = Counter(c["domain"] for c in cards)
    n = len(cards)
    k = len(dom_counts)
    if k <= 1:
        entropy_norm = 0.0
    else:
        ent = -sum((v / n) * math.log2(v / n) for v in dom_counts.values())
        entropy_norm = ent / math.log2(k)

    return {
        "count": n,
        "schema_pass_rate": schema_ok / n,
        "length_bias_rate": biased / n,
        "leak_rate": leaks / n,
        "duplicate_pair_rate": (dup_pairs / pairs) if pairs else 0.0,
        "format_streak_violations": streaks,
        "domain_entropy_norm": entropy_norm,
        "flow_zone_hit_rate": flow_hits / n,
    }


def baseline_v1_feed(
    pool: List[Dict[str, Any]],
    interests: List[str],
    count: int,
    rng: random.Random,
) -> List[Dict[str, Any]]:
    """Naive single-pass baseline: filter by interest, sample with replacement, no gate/dedup/interleave."""
    candidates = [c for c in pool if c.get("domain") in interests] or list(pool)
    return [rng.choice(candidates) for _ in range(count)]


def sparkdeck_v2_feed(
    pool: List[Dict[str, Any]],
    interests: List[str],
    user_elo: float,
    count: int,
    rng: random.Random,
    *,
    seen_ids: Optional[set] = None,
    include_logic_grid: bool = True,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Full 4-stage pipeline: Plan -> Candidate Gen -> Critic/Dedup -> Adaptive Rank."""
    # Stage 1: Plan
    active_interests = interests or sorted({c["domain"] for c in pool})
    candidates = [c for c in pool if c.get("domain") in active_interests]

    # Stage 2: Add procedural solvable logic grids matching the user's Elo
    if include_logic_grid:
        num_grids = max(1, count // 5)
        for i in range(num_grids):
            dom = active_interests[i % len(active_interests)]
            candidates.append(make_logic_grid_card(dom, int(user_elo), rng, i + 1))

    # Stage 3: Critic/Verifier + Deduplication
    verified: List[Dict[str, Any]] = []
    rejected = 0
    repaired = 0
    reject_reasons: Counter[str] = Counter()
    for c in candidates:
        vr = verify_and_repair_card(c, require_source=True, allow_repair=True)
        if vr.passed:
            verified.append(vr.card)
            if vr.repaired:
                repaired += 1
        else:
            rejected += 1
            for r in vr.reasons:
                reject_reasons[r] += 1

    deduped, dedup_dropped = deduplicate_cards(verified, seen_ids=seen_ids)

    # Stage 4: Adaptive Elo + format-diversity interleaving
    ranked = interleave_diverse_feed(deduped, count=count, user_elo=user_elo)

    trace = {
        "stage1_interests": active_interests,
        "stage2_candidates": len(candidates),
        "stage3_verified": len(verified),
        "stage3_repaired": repaired,
        "stage3_rejected": rejected,
        "stage3_reject_reasons": dict(reject_reasons),
        "stage3_dedup_dropped": dedup_dropped,
        "stage4_selected": len(ranked),
    }
    return ranked, trace
