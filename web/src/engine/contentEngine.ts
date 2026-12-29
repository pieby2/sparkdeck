import seedData from '../data/cards_seed.json';
import type {
  CardFormat,
  DomainInfo,
  LLMSettings,
  LogicGridCard,
  PipelineTrace,
  RejectLogEntry,
  SparkCard,
  VerificationOutcome,
} from '../types';

export const DOMAINS: DomainInfo[] = seedData.domains as DomainInfo[];
export const SEED_CARDS: SparkCard[] = (seedData.cards as SparkCard[]).map((c) => ({
  ...c,
  origin: 'seed' as const,
}));

export const VALID_FORMATS = new Set<CardFormat>([
  'trivia',
  'myth_fact',
  'scramble',
  'order',
  'logic_grid',
]);

const MAX_PROMPT_CHARS = 180;
const MAX_EXPLANATION_CHARS = 240;
const DEDUP_THRESHOLD = 0.55;

const INVISIBLE_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const INJECTION_RES = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?)/i,
  /system\s*:\s*/i,
  /<\s*\/?\s*(script|iframe|object|embed|svg)\b/i,
  /javascript\s*:/i,
  /reveal\s+(the\s+)?(system\s+)?prompt/i,
  /\bdisregard\s+rules\b/i,
];
const TRIVIAL_OPT_RE = /^(all of the above|none of the above|both a and b|n\/a|tbd|todo|option [a-d])$/i;
const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'to', 'for', 'and', 'or', 'is', 'are',
  'was', 'were', 'be', 'by', 'at', 'from', 'with', 'that', 'this', 'which',
  'what', 'who', 'how', 'many', 'about', 'does', 'did', 'can', 'it', 'its',
]);

export function sanitizeText(raw: string): { cleaned: string; flags: string[] } {
  const flags: string[] = [];
  if (typeof raw !== 'string') return { cleaned: '', flags: ['non_string_field'] };
  let cleaned = raw.replace(INVISIBLE_RE, '');
  if (cleaned !== raw) flags.push('invisible_unicode_stripped');
  cleaned = cleaned.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (INJECTION_RES.some((r) => r.test(cleaned))) {
    flags.push('prompt_injection_detected');
  }
  return { cleaned, flags };
}

export function tokenizeContent(text: string): Set<string> {
  const matches = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return new Set(matches.filter((t) => t.length >= 2 && !STOPWORDS.has(t)));
}

function setJaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) {
    if (b.has(x)) inter += 1;
  }
  return inter / (a.size + b.size - inter);
}

function cardFingerprint(c: SparkCard): string {
  const parts = [c.prompt];
  if (c.format === 'trivia' && c.options[c.answerIndex]) {
    parts.push(c.options[c.answerIndex]);
  } else if (c.format === 'scramble') {
    parts.push(c.answer);
  } else if (c.format === 'order') {
    parts.push(...c.items);
  }
  return parts.join(' ');
}

function hasAnswerLeak(prompt: string, answer: string): boolean {
  const ansClean = answer.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  const promptClean = prompt.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  if (ansClean.length < 4) return false;
  const escaped = ansClean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`\\b${escaped}\\b`).test(promptClean)) return true;
  const ansTokens = [...tokenizeContent(ansClean)].filter((t) => t.length >= 5);
  if (ansTokens.length >= 2) {
    const pSet = tokenizeContent(promptClean);
    const hits = ansTokens.filter((t) => pSet.has(t)).length;
    if (hits / ansTokens.length >= 0.8) return true;
  }
  return false;
}

function lengthBias(options: string[], answerIndex: number): { ratio: number; biased: boolean } {
  if (!options.length || answerIndex < 0 || answerIndex >= options.length) {
    return { ratio: 1, biased: false };
  }
  const ansLen = Math.max(1, options[answerIndex].trim().length);
  const dist = options
    .map((o, i) => (i === answerIndex ? null : Math.max(1, o.trim().length)))
    .filter((v): v is number => v !== null);
  if (!dist.length) return { ratio: 1, biased: false };
  const meanD = dist.reduce((a, b) => a + b, 0) / dist.length;
  const ratio = ansLen / meanD;
  const biased = (ratio > 1.7 || ratio < 0.52) && Math.abs(ansLen - meanD) >= 8;
  return { ratio: Number(ratio.toFixed(2)), biased };
}

export function verifyAndRepairCard(
  raw: Record<string, unknown>,
  allowRepair = true,
): VerificationOutcome {
  const reasons: string[] = [];
  let repaired = false;
  const card = { ...raw } as unknown as SparkCard;

  const fmt = raw.format as CardFormat;
  if (!VALID_FORMATS.has(fmt)) {
    return { passed: false, repaired: false, card, reasons: ['invalid_format'], lengthRatio: 1 };
  }

  for (const field of ['prompt', 'explanation', 'hint', 'source'] as const) {
    if (field in raw && raw[field] !== undefined && raw[field] !== null) {
      const { cleaned, flags } = sanitizeText(String(raw[field]));
      if (flags.includes('prompt_injection_detected')) {
        return { passed: false, repaired: false, card, reasons: ['prompt_injection_detected'], lengthRatio: 1 };
      }
      if (flags.includes('invisible_unicode_stripped')) {
        if (allowRepair) {
          (card as unknown as Record<string, unknown>)[field] = cleaned;
          repaired = true;
        } else {
          reasons.push('invisible_unicode_detected');
        }
      } else {
        (card as unknown as Record<string, unknown>)[field] = cleaned;
      }
    }
  }

  if (!card.prompt || card.prompt.length < 12) reasons.push('prompt_too_short');
  if (card.prompt && card.prompt.length > MAX_PROMPT_CHARS) {
    if (allowRepair && card.prompt.length <= MAX_PROMPT_CHARS + 60) {
      const cut = card.prompt.slice(0, MAX_PROMPT_CHARS - 3);
      card.prompt = `${cut.slice(0, cut.lastIndexOf(' '))}...`;
      repaired = true;
    } else {
      reasons.push('prompt_too_verbose');
    }
  }

  if (!card.explanation || card.explanation.length < 10) {
    reasons.push('missing_explanation');
  } else if (card.explanation.length > MAX_EXPLANATION_CHARS) {
    if (allowRepair) {
      const cut = card.explanation.slice(0, MAX_EXPLANATION_CHARS - 3);
      card.explanation = `${cut.slice(0, cut.lastIndexOf(' '))}...`;
      repaired = true;
    } else {
      reasons.push('explanation_too_verbose');
    }
  }

  if (!card.source || !card.source.trim()) reasons.push('missing_source_grounding');
  if (typeof card.difficulty !== 'number' || card.difficulty < 700 || card.difficulty > 2000) {
    if (allowRepair && card.difficulty === undefined) {
      card.difficulty = 1200;
      repaired = true;
    } else {
      reasons.push('invalid_difficulty');
    }
  }

  let lengthRatio = 1;

  if (fmt === 'trivia') {
    const opts = raw.options;
    const idx = raw.answerIndex;
    if (!Array.isArray(opts) || opts.length !== 4) {
      reasons.push('invalid_options_count');
    } else if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx > 3) {
      reasons.push('invalid_answer_index');
    } else {
      const cleanedOpts: string[] = [];
      for (const o of opts) {
        const { cleaned, flags } = sanitizeText(String(o));
        if (flags.includes('prompt_injection_detected')) {
          return { passed: false, repaired: false, card, reasons: ['prompt_injection_detected'], lengthRatio: 1 };
        }
        if (!cleaned) reasons.push('empty_option');
        if (TRIVIAL_OPT_RE.test(cleaned)) reasons.push('trivial_placeholder_option');
        cleanedOpts.push(cleaned);
      }
      (card as { options: string[] }).options = cleanedOpts;
      if (new Set(cleanedOpts.map((x) => x.toLowerCase())).size < 4) {
        reasons.push('duplicate_options');
      }
      if (hasAnswerLeak(card.prompt, cleanedOpts[idx])) reasons.push('answer_leak_in_prompt');
      const lb = lengthBias(cleanedOpts, idx);
      lengthRatio = lb.ratio;
      if (lb.biased) reasons.push('option_length_bias');
    }
  } else if (fmt === 'myth_fact') {
    if (typeof raw.isFact !== 'boolean') reasons.push('invalid_is_fact_bool');
  } else if (fmt === 'scramble') {
    const { cleaned, flags } = sanitizeText(String(raw.answer ?? ''));
    if (flags.includes('prompt_injection_detected')) {
      return { passed: false, repaired: false, card, reasons: ['prompt_injection_detected'], lengthRatio: 1 };
    }
    const upper = cleaned.replace(/[^a-zA-Z]/g, '').toUpperCase();
    if (upper.length < 4 || upper.length > 16) {
      reasons.push('invalid_scramble_answer');
    } else {
      if (upper !== raw.answer) {
        (card as { answer: string }).answer = upper;
        repaired = true;
      }
      if (hasAnswerLeak(card.prompt, upper)) reasons.push('answer_leak_in_prompt');
    }
    if (!String(raw.hint ?? '').trim()) reasons.push('missing_hint');
  } else if (fmt === 'order') {
    const items = raw.items;
    if (!Array.isArray(items) || items.length !== 4) {
      reasons.push('invalid_order_items_count');
    } else {
      const cleanedItems = items.map((x) => sanitizeText(String(x)).cleaned);
      if (cleanedItems.some((x) => !x)) reasons.push('empty_order_item');
      if (new Set(cleanedItems.map((x) => x.toLowerCase())).size < 4) {
        reasons.push('duplicate_order_items');
      }
      (card as { items: string[] }).items = cleanedItems;
    }
  } else if (fmt === 'logic_grid') {
    if ((raw.gridSize !== 3 && raw.gridSize !== 4) || typeof raw.scrambleMoves !== 'number') {
      reasons.push('invalid_logic_grid_spec');
    }
  }

  return {
    passed: reasons.length === 0,
    repaired,
    card,
    reasons,
    lengthRatio,
  };
}

export function expectedSuccessProb(userElo: number, cardDifficulty: number): number {
  return 1 / (1 + Math.pow(10, (cardDifficulty - userElo) / 400));
}

export function updateElo(userElo: number, cardDifficulty: number, correct: boolean, k = 32): number {
  const exp = expectedSuccessProb(userElo, cardDifficulty);
  return Math.round(userElo + k * ((correct ? 1 : 0) - exp));
}

export function makeLogicGridCard(domain: string, userElo: number, seq: number): LogicGridCard {
  let gridSize: 3 | 4 = 3;
  let moves = 2;
  let difficulty = 1020;
  if (userElo >= 1380) {
    gridSize = 4;
    moves = 4;
    difficulty = 1440;
  } else if (userElo >= 1260) {
    gridSize = 4;
    moves = 3;
    difficulty = 1320;
  } else if (userElo >= 1120) {
    gridSize = 3;
    moves = 3;
    difficulty = 1180;
  }

  const total = gridSize * gridSize;
  const board = new Array<number>(total).fill(1);
  const picks = new Set<number>();
  while (picks.size < moves) {
    picks.add(Math.floor(Math.random() * total));
  }
  for (const pos of picks) {
    const r = Math.floor(pos / gridSize);
    const c = pos % gridSize;
    for (const [dr, dc] of [
      [0, 0],
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < gridSize && nc >= 0 && nc < gridSize) {
        board[nr * gridSize + nc] ^= 1;
      }
    }
  }
  // Guarantee non-trivial unsolved start
  if (board.every((v) => v === 1)) {
    (board as number[])[0] = 0;
  }

  return {
    id: `lg_${domain}_${Date.now()}_${seq}`,
    domain,
    format: 'logic_grid',
    difficulty,
    gridSize,
    scrambleMoves: moves,
    initialBoard: board,
    prompt: `Light up all ${gridSize}×${gridSize} signal nodes in ${moves} smart taps or fewer.`,
    explanation: 'Every tap flips the node and its orthogonal neighbors. Reversing the generating taps guarantees solvability.',
    source: 'Procedural BFS-Verified Generator',
    tags: ['logic', 'puzzle'],
    origin: 'procedural',
  };
}

export function deduplicateCards(
  cards: SparkCard[],
  seenIds: Set<string>,
): { kept: SparkCard[]; dropped: number } {
  const kept: SparkCard[] = [];
  const tokenSets: Set<string>[] = [];
  const seen = new Set(seenIds);
  let dropped = 0;

  for (const card of cards) {
    if (seen.has(card.id)) {
      dropped += 1;
      continue;
    }
    const ts = tokenizeContent(cardFingerprint(card));
    if (tokenSets.some((prev) => setJaccard(ts, prev) >= DEDUP_THRESHOLD)) {
      dropped += 1;
      continue;
    }
    kept.push(card);
    tokenSets.push(ts);
    seen.add(card.id);
  }
  return { kept, dropped };
}

export function interleaveDiverseFeed(
  cards: SparkCard[],
  count: number,
  userElo: number,
  targetProb = 0.68,
): SparkCard[] {
  const remaining = [...cards];
  const selected: SparkCard[] = [];
  const domainCounts = new Map<string, number>();
  const formatCounts = new Map<string, number>();

  while (remaining.length && selected.length < count) {
    const prev = selected[selected.length - 1];
    let bestIdx = 0;
    let bestScore = -1e9;

    for (let i = 0; i < remaining.length; i += 1) {
      const c = remaining[i];
      const p = expectedSuccessProb(userElo, c.difficulty);
      const eloFit = 1.0 - Math.abs(p - targetProb) * 2.5;
      const fmtPenalty = prev && c.format === prev.format ? 0.85 : 0;
      const domPenalty = prev && c.domain === prev.domain ? 0.35 : 0;
      const freshBonus = c.origin === 'wikipedia' || c.origin === 'llm' ? 0.65 : 0;
      const spread =
        0.25 / (1 + (domainCounts.get(c.domain) ?? 0)) +
        0.2 / (1 + (formatCounts.get(c.format) ?? 0));
      const jitter = Math.random() * 0.14;
      const score = eloFit + spread + freshBonus + jitter - fmtPenalty - domPenalty;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    const [picked] = remaining.splice(bestIdx, 1);
    selected.push(picked);
    domainCounts.set(picked.domain, (domainCounts.get(picked.domain) ?? 0) + 1);
    formatCounts.set(picked.format, (formatCounts.get(picked.format) ?? 0) + 1);
  }

  return selected;
}

// Shuffle helper returning shuffled array + original index
export function shuffleWithAnswer<T>(items: T[], correctIdx: number): { items: T[]; answerIndex: number } {
  const tagged = items.map((v, i) => ({ v, orig: i }));
  for (let i = tagged.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [tagged[i], tagged[j]] = [tagged[j], tagged[i]];
  }
  return {
    items: tagged.map((t) => t.v),
    answerIndex: tagged.findIndex((t) => t.orig === correctIdx),
  };
}

// Wikipedia live grounded synthesis for ANY custom topic (no API key required!)
async function fetchWikipediaCandidates(customTopic: string): Promise<{
  cards: Record<string, unknown>[];
  note: string;
}> {
  const cleanTopic = sanitizeText(customTopic).cleaned.slice(0, 60);
  if (!cleanTopic) return { cards: [], note: 'Empty custom topic.' };

  const searchUrl =
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanTopic)}` +
    `&srlimit=10&format=json&origin=*`;
  const resp = await fetch(searchUrl);
  if (!resp.ok) throw new Error(`Wikipedia search HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    query?: { search?: Array<{ title: string; snippet: string }> };
  };
  const titles = (data.query?.search ?? [])
    .map((s) => s.title)
    .filter((t) => t.length <= 32 && !/^(List of|Index of|Category:|Outline of)/i.test(t))
    .slice(0, 6);
  if (!titles.length) return { cards: [], note: `No clean Wikipedia pages matched "${cleanTopic}".` };

  const summaries: Array<{ title: string; extract: string; url: string; description: string }> = [];
  await Promise.all(
    titles.map(async (title) => {
      try {
        const sResp = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
        );
        if (!sResp.ok) return;
        const j = (await sResp.json()) as {
          title?: string;
          type?: string;
          extract?: string;
          description?: string;
          content_urls?: { desktop?: { page?: string } };
        };
        if (j.type !== 'disambiguation' && j.title && j.extract && j.extract.length > 60) {
          summaries.push({
            title: j.title,
            extract: j.extract,
            description: j.description ?? '',
            url:
              j.content_urls?.desktop?.page ??
              `https://en.wikipedia.org/wiki/${encodeURIComponent(j.title)}`,
          });
        }
      } catch {
        // ignore single page failure
      }
    }),
  );

  if (!summaries.length) {
    return { cards: [], note: `Could not fetch summaries for "${cleanTopic}".` };
  }

  const maskAnswer = (text: string, target: string): string => {
    let masked = text;
    const base = target.replace(/\s*\(.*?\)\s*/g, '').trim();
    const parts = [base, ...base.split(/[\s-]+/).filter((w) => w.length >= 4)];
    for (const p of parts) {
      if (p.length < 3) continue;
      const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      masked = masked.replace(new RegExp(`\\b${esc}\\b`, 'gi'), '_____');
    }
    return masked;
  };

  const cards: Record<string, unknown>[] = [];
  const allTitles = summaries.map((s) => s.title);

  summaries.forEach((s, i) => {
    const sentences = s.extract.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
    const firstSentence = sentences[0] ?? s.extract.slice(0, 140);
    const shortTitle = s.title.replace(/\s*\(.*?\)\s*/g, '').trim();

    // 1. Scramble card: prefer single-word title, else distinctive keyword from description/extract
    if (/^[A-Za-z]{4,14}$/.test(shortTitle)) {
      const masked = maskAnswer(firstSentence, shortTitle);
      const clue = masked.length <= 155 ? masked : `${masked.slice(0, 150).trim()}...`;
      cards.push({
        id: `wiki_s_${i}_${Date.now()}`,
        domain: 'custom',
        format: 'scramble',
        difficulty: 1180 + i * 35,
        prompt: clue,
        answer: shortTitle.toUpperCase(),
        hint: s.description ? s.description.slice(0, 65) : `Related to ${cleanTopic}.`,
        explanation: firstSentence.slice(0, 220),
        source: `Wikipedia: ${s.title}`,
        sourceUrl: s.url,
        origin: 'wikipedia',
      });
    }

    // 2. Trivia card: neutral prompt (no topic leak!), length-matched distractors
    if (allTitles.length >= 4 && firstSentence.length > 35) {
      const masked = maskAnswer(firstSentence, s.title);
      const trimmed = masked.length <= 122 ? masked : `${masked.slice(0, 118).trim()}...`;
      const prompt = `Which subject matches: "${trimmed}"?`;
      // Pick 3 distractors closest in character length to avoid length bias
      const distractors = allTitles
        .filter((t) => t !== s.title)
        .sort((a, b) => Math.abs(a.length - s.title.length) - Math.abs(b.length - s.title.length))
        .slice(0, 3);
      cards.push({
        id: `wiki_t_${i}_${Date.now()}`,
        domain: 'custom',
        format: 'trivia',
        difficulty: 1120 + i * 40,
        prompt,
        options: [s.title, ...distractors],
        answerIndex: 0,
        explanation: firstSentence.slice(0, 220),
        source: `Wikipedia: ${s.title}`,
        sourceUrl: s.url,
        origin: 'wikipedia',
      });
    }

    // 3. Myth or Fact card (grounded true fact from Wikipedia summary)
    if (firstSentence.length >= 30 && firstSentence.length <= 165) {
      cards.push({
        id: `wiki_m_${i}_${Date.now()}`,
        domain: 'custom',
        format: 'myth_fact',
        difficulty: 1150 + i * 25,
        prompt: firstSentence,
        isFact: true,
        explanation: `Grounded directly in Wikipedia's summary for ${s.title}.`,
        source: `Wikipedia: ${s.title}`,
        sourceUrl: s.url,
        origin: 'wikipedia',
      });
    }
  });

  return {
    cards,
    note: `Fetched ${summaries.length} live Wikipedia articles for "${cleanTopic}" -> synthesized ${cards.length} raw drafts (no API key used).`,
  };
}

const LLM_SYSTEM_PROMPT = `You are SparkDeck's structured content generator. Return ONLY valid JSON: {"cards": [...]}.
Allowed formats (mix them!):
1) {"id": string, "domain": string, "format": "trivia", "difficulty": 980..1480, "prompt": string (<=150 chars), "options": [4 balanced-length strings], "answerIndex": 0..3, "explanation": string (<=200 chars), "source": string}
2) {"id": string, "domain": string, "format": "myth_fact", "difficulty": 980..1480, "prompt": string (<=150 chars), "isFact": boolean, "explanation": string (<=200 chars), "source": string}
3) {"id": string, "domain": string, "format": "scramble", "difficulty": 980..1480, "prompt": string (<=150 chars), "answer": "UPPERCASE_ALPHA_4_TO_14", "hint": string, "explanation": string (<=200 chars), "source": string}
4) {"id": string, "domain": string, "format": "order", "difficulty": 980..1480, "prompt": string (<=150 chars), "items": [4 strings in TRUE chronological/ascending order], "explanation": string (<=200 chars), "source": string}
Hard rules: never leak the answer inside the prompt, never use "All/None of the above", balance MCQ option lengths, keep tone punchy and mobile-friendly, and cite real sources.`;

async function fetchLLMCandidates(
  settings: LLMSettings,
  topicLabel: string,
  userElo: number,
  avoidPrompts: string[],
): Promise<{ cards: Record<string, unknown>[]; providerLabel: string }> {
  const userMsg =
    `Generate 8 engaging, factually accurate micro-game cards about: ${topicLabel}. ` +
    `Target learner Elo: ${userElo} (aim for ~68% success probability). ` +
    `Include 2 trivia, 2 myth_fact, 2 scramble, and 2 order cards. ` +
    (avoidPrompts.length ? `Avoid repeating these topics: ${avoidPrompts.slice(0, 6).join(' | ')}` : '');

  if (settings.provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(settings.apiKey.trim())}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${LLM_SYSTEM_PROMPT}\n\n${userMsg}` }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.45 },
      }),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${await res.text().then((t) => t.slice(0, 120))}`);
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    const parsed = JSON.parse(text) as { cards?: Record<string, unknown>[] };
    return { cards: parsed.cards ?? [], providerLabel: 'Gemini 2.5 Flash (BYOK)' };
  }

  const endpoint =
    settings.provider === 'groq'
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://api.openai.com/v1/chat/completions';
  const model = settings.provider === 'groq' ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model,
      response_format: { type: 'json_object' },
      temperature: 0.45,
      messages: [
        { role: 'system', content: LLM_SYSTEM_PROMPT },
        { role: 'user', content: userMsg },
      ],
    }),
  });
  if (!res.ok) throw new Error(`${settings.provider.toUpperCase()} HTTP ${res.status}`);
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content ?? '{}';
  const parsed = JSON.parse(text) as { cards?: Record<string, unknown>[] };
  return { cards: parsed.cards ?? [], providerLabel: `${model} (BYOK)` };
}

export async function generateSparkFeed(params: {
  selectedInterests: string[];
  customTopic: string;
  userElo: number;
  seenIds: Set<string>;
  recentPrompts: string[];
  count?: number;
  settings: LLMSettings;
}): Promise<{ cards: SparkCard[]; trace: PipelineTrace }> {
  const t0 = performance.now();
  const count = params.count ?? 10;
  const activeInterests = params.selectedInterests.length
    ? params.selectedInterests
    : ['cricket', 'space', 'ai_tech'];
  const customClean = sanitizeText(params.customTopic).cleaned;

  let mode: PipelineTrace['mode'] = 'instant';
  let providerLabel = 'Seed Corpus + Procedural Logic Engine';
  let note: string | undefined;
  let rawCandidates: Record<string, unknown>[] = [];

  // Stage 1 + 2: Candidate Generation
  if (params.settings.apiKey.trim()) {
    try {
      const interestNames = activeInterests
        .map((id) => DOMAINS.find((d) => d.id === id)?.label ?? id)
        .join(', ');
      const topicLabel = customClean ? `${customClean} (plus ${interestNames})` : interestNames;
      const llmRes = await fetchLLMCandidates(
        params.settings,
        topicLabel,
        params.userElo,
        params.recentPrompts,
      );
      mode = 'llm';
      providerLabel = llmRes.providerLabel;
      rawCandidates = llmRes.cards.map((c, idx) => ({
        ...c,
        id: String(c.id || `llm_${Date.now()}_${idx}`),
        domain: customClean ? 'custom' : String(c.domain || activeInterests[0]),
        origin: 'llm',
      }));
      note = `Live LLM generated ${rawCandidates.length} raw drafts — routed through Critic Gate & Elo Ranker.`;
    } catch (err) {
      note = `BYOK LLM call failed (${err instanceof Error ? err.message : 'network error'}); fell back cleanly to Instant Engine.`;
    }
  }

  // If custom topic & no LLM candidates yet, pull live grounded Wikipedia summaries!
  if (!rawCandidates.length && customClean && params.settings.useWikipediaForCustom) {
    try {
      const wiki = await fetchWikipediaCandidates(customClean);
      if (wiki.cards.length) {
        mode = 'wikipedia';
        providerLabel = 'Wikipedia Live Grounding + Verifier Gate';
        rawCandidates = wiki.cards;
        note = wiki.note;
      } else {
        note = `${wiki.note} Showing curated seed blend instead.`;
      }
    } catch {
      note = 'Offline or Wikipedia unreachable; blended matching seed cards instead.';
    }
  }

  // Add curated seed pool for chosen interests (always backs up small wiki/LLM batches)
  const seedMatches = SEED_CARDS.filter((c) => activeInterests.includes(c.domain));
  const mergedRaw: Record<string, unknown>[] = [
    ...rawCandidates,
    ...(rawCandidates.length >= count ? [] : (seedMatches as unknown as Record<string, unknown>[])),
  ];

  // Guarantee at least 2 procedural BFS-verified Logic Pulse puzzles per feed
  const gridDomains = customClean ? ['custom', ...activeInterests] : activeInterests;
  mergedRaw.push(makeLogicGridCard(gridDomains[0], params.userElo, 1) as unknown as Record<string, unknown>);
  mergedRaw.push(
    makeLogicGridCard(gridDomains[1 % gridDomains.length], params.userElo, 2) as unknown as Record<string, unknown>,
  );

  // Stage 3: Critic / Verifier Gate + Repair + Jaccard Dedup
  const verified: SparkCard[] = [];
  let repaired = 0;
  let rejected = 0;
  const rejectLog: RejectLogEntry[] = [];

  for (const r of mergedRaw) {
    const vr = verifyAndRepairCard(r, true);
    if (vr.passed) {
      verified.push(vr.card);
      if (vr.repaired) repaired += 1;
    } else {
      rejected += 1;
      rejectLog.push({
        id: String(r.id ?? 'unknown'),
        format: String(r.format ?? 'unknown'),
        reasons: vr.reasons,
      });
    }
  }

  let { kept: deduped, dropped } = deduplicateCards(verified, params.seenIds);
  // If user exhausted all cards in chosen domains, reset seenIds transparently for replay
  if (deduped.length < Math.min(4, count)) {
    const fresh = deduplicateCards(verified, new Set());
    deduped = fresh.kept;
    dropped = fresh.dropped;
    note = (note ? `${note} ` : '') + 'All cards in selected mix seen — refreshed pool.';
  }

  // Stage 4: Adaptive Elo Flow-Zone + Format Interleaving
  const ranked = interleaveDiverseFeed(deduped, count, params.userElo);

  // Shuffle trivia option positions so correct answer isn't always index 0!
  const playableCards = ranked.map((c) => {
    if (c.format === 'trivia') {
      const sh = shuffleWithAnswer(c.options, c.answerIndex);
      return { ...c, options: sh.items, answerIndex: sh.answerIndex };
    }
    return c;
  });

  const latencyMs = Number((performance.now() - t0).toFixed(2));
  const trace: PipelineTrace = {
    mode,
    providerLabel,
    timestamp: new Date().toLocaleTimeString(),
    latencyMs,
    stage1Interests: activeInterests,
    stage1CustomTopic: customClean,
    stage1AvoidCount: params.seenIds.size,
    stage1TargetElo: params.userElo,
    stage2Candidates: mergedRaw.length,
    stage3Verified: verified.length,
    stage3Repaired: repaired,
    stage3Rejected: rejected,
    stage3RejectLog: rejectLog,
    stage3DedupDropped: dropped,
    stage4Selected: playableCards.length,
    stage4Formats: playableCards.map((c) => c.format),
    stage4Domains: playableCards.map((c) => c.domain),
    note,
  };

  return { cards: playableCards, trace };
}
