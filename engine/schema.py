"""Typed schema, prompt-injection sanitization, and card integrity rules."""
from __future__ import annotations

import re
import unicodedata
from typing import Any, Dict, List, Tuple

VALID_FORMATS = {"trivia", "myth_fact", "scramble", "order", "logic_grid"}

# Zero-width & bidi control chars commonly abused in prompt-injection payloads
_INVISIBLE_CHARS_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]")
_INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?)", re.I),
    re.compile(r"system\s*:\s*", re.I),
    re.compile(r"<\s*/?\s*(script|iframe|object|embed|svg)\b", re.I),
    re.compile(r"javascript\s*:", re.I),
    re.compile(r"reveal\s+(the\s+)?(system\s+)?prompt", re.I),
    re.compile(r"\bdisregard\s+rules\b", re.I),
]
_STOPWORDS = {
    "the", "a", "an", "of", "in", "on", "to", "for", "and", "or", "is", "are",
    "was", "were", "be", "by", "at", "from", "with", "that", "this", "which",
    "what", "who", "how", "many", "about", "does", "did", "can", "it", "its",
}
_TRIVIAL_OPTION_PATTERNS = re.compile(
    r"^(all of the above|none of the above|both a and b|n/a|tbd|todo|option [a-d])$",
    re.I,
)


def sanitize_untrusted_text(text: str) -> Tuple[str, List[str]]:
    """Normalize NFKC, strip invisible Unicode/bidi controls, flag injection patterns."""
    flags: List[str] = []
    if not isinstance(text, str):
        return "", ["non_string_field"]
    cleaned = _INVISIBLE_CHARS_RE.sub("", text)
    if cleaned != text:
        flags.append("invisible_unicode_stripped")
    cleaned = unicodedata.normalize("NFKC", cleaned).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    for pat in _INJECTION_PATTERNS:
        if pat.search(cleaned):
            flags.append("prompt_injection_detected")
            break
    return cleaned, flags


def tokenize_content(text: str) -> List[str]:
    """Lowercase alphanumeric content tokens excluding stopwords."""
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    return [t for t in tokens if len(t) >= 2 and t not in _STOPWORDS]


def jaccard_similarity(a: str, b: str) -> float:
    """Token Jaccard similarity in [0, 1] for deduplication."""
    sa = set(tokenize_content(a))
    sb = set(tokenize_content(b))
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)


def has_answer_leak(prompt: str, answer: str) -> bool:
    """Check whether a card prompt accidentally reveals the answer verbatim."""
    ans_clean = re.sub(r"[^a-z0-9\s]", "", answer.lower()).strip()
    prompt_clean = re.sub(r"[^a-z0-9\s]", "", prompt.lower()).strip()
    if len(ans_clean) < 4:
        return False
    # Exact phrase containment (word boundary)
    pattern = rf"\b{re.escape(ans_clean)}\b"
    if re.search(pattern, prompt_clean):
        return True
    # Content token overlap for multi-word answers (excluding generic units/words)
    ans_tokens = [t for t in tokenize_content(ans_clean) if len(t) >= 5]
    if ans_tokens:
        p_set = set(tokenize_content(prompt_clean))
        matched = sum(1 for t in ans_tokens if t in p_set)
        if matched / len(ans_tokens) >= 0.8 and len(ans_tokens) >= 2:
            return True
    return False


def option_length_bias_ratio(options: List[str], answer_index: int) -> Tuple[float, bool]:
    """Return (ratio vs mean distractor length, is_biased flag)."""
    if not options or not (0 <= answer_index < len(options)):
        return 1.0, False
    ans_len = max(1, len(options[answer_index].strip()))
    distractors = [max(1, len(o.strip())) for i, o in enumerate(options) if i != answer_index]
    if not distractors:
        return 1.0, False
    mean_d = sum(distractors) / len(distractors)
    ratio = ans_len / mean_d
    # Flag severe length giveaway (too long or too short relative to distractors)
    biased = (ratio > 1.70 or ratio < 0.52) and abs(ans_len - mean_d) >= 8
    return round(ratio, 3), biased


def card_fingerprint_text(card: Dict[str, Any]) -> str:
    """Canonical text used for semantic-ish near-duplicate detection."""
    parts = [str(card.get("prompt", ""))]
    fmt = card.get("format")
    if fmt == "trivia":
        opts = card.get("options") or []
        idx = card.get("answerIndex")
        if isinstance(idx, int) and 0 <= idx < len(opts):
            parts.append(str(opts[idx]))
    elif fmt == "scramble":
        parts.append(str(card.get("answer", "")))
    elif fmt == "order":
        parts.extend(str(x) for x in (card.get("items") or []))
    return " ".join(parts)
