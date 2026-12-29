import { solveGrid, tapGrid } from '../engine/grid';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Delete,
  ExternalLink,
  HelpCircle,
  Layers,
  Lightbulb,
  RotateCcw,
  ShieldCheck,
  Shuffle,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { DOMAINS, expectedSuccessProb } from '../engine/contentEngine';
import { burstConfetti } from '../engine/confetti';
import { playCorrect, playSwipe, playTap, playWrong } from '../engine/sound';
import type { CardFormat, LogicGridCard, OrderCard, ScrambleCard, SparkCard } from '../types';

export const FORMAT_META: Record<
  CardFormat,
  { label: string; badge: string; accent: string; glow: string }
> = {
  trivia: { label: 'Rapid Trivia', badge: 'MCQ', accent: '#38BDF8', glow: 'rgba(56,189,248,0.18)' },
  myth_fact: { label: 'Myth or Fact', badge: 'SWIPE', accent: '#FB7185', glow: 'rgba(251,113,133,0.18)' },
  scramble: { label: 'Cipher Scramble', badge: 'WORD', accent: '#FBBF24', glow: 'rgba(251,191,36,0.18)' },
  order: { label: 'Order-It', badge: 'RANK', accent: '#2DD4BF', glow: 'rgba(45,212,191,0.18)' },
  logic_grid: { label: 'Signal Grid', badge: 'LOGIC', accent: '#FB923C', glow: 'rgba(251,146,60,0.18)' },
};

export interface CardResult {
  correct: boolean;
  detail?: string;
  xpGain: number;
  picked: number | null;
  board: number[];
  moves: number;
  ranked: string[];
}

interface CardStageProps {
  results: WeakMap<SparkCard, CardResult>;
  shortcutsEnabled: boolean;
  cards: SparkCard[];
  currentIndex: number;
  userElo: number;
  streak: number;
  soundEnabled: boolean;
  onAnswer: (card: SparkCard, correct: boolean, responseMs: number) => void;
  onNavigate: (delta: number) => void;
  onRefreshFeed: () => void;
  loading: boolean;
  customTopic: string;
}

function deterministicShuffle<T>(arr: T[], seedStr: string): T[] {
  const out = [...arr];
  let seed = 0;
  for (let i = 0; i < seedStr.length; i += 1) {
    seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  const rand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export const CardStage: React.FC<CardStageProps> = ({
  cards,
  results,
  shortcutsEnabled,
  currentIndex,
  userElo,
  streak,
  soundEnabled,
  onAnswer,
  onNavigate,
  onRefreshFeed,
  loading,
  customTopic,
}) => {
  const card = cards[currentIndex];
  const [resolved, setResolved] = useState<{ correct: boolean; detail?: string; xpGain: number } | null>(null);
  const [pickedOption, setPickedOption] = useState<number | null>(null);
  const [hintShown, setHintShown] = useState(false);

  // Scramble state
  const [tileOrder, setTileOrder] = useState<Array<{ id: number; ch: string; used: boolean }>>([]);
  const [typedIds, setTypedIds] = useState<number[]>([]);

  // Order-It state
  const [orderPool, setOrderPool] = useState<string[]>([]);
  const [rankedItems, setRankedItems] = useState<string[]>([]);

  // Logic Grid state
  const [board, setBoard] = useState<number[]>([]);
  const [movesUsed, setMovesUsed] = useState(0);

  // Myth/Fact drag physics state
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const cardShownAtRef = useRef<number>(Date.now());
  const stageRef = useRef<HTMLDivElement>(null);

  // Reset per-card state whenever card changes
  useEffect(() => {
    if (!card) return;
    const saved = results.get(card);
    setResolved(saved ?? null);
    setPickedOption(saved?.picked ?? null);
    setHintShown(false);
    setDragX(0);
    setIsDragging(false);
    cardShownAtRef.current = Date.now();

    if (card.format === 'scramble') {
      const letters = card.answer.split('').map((ch, idx) => ({ id: idx, ch, used: false }));
      let shuffled = deterministicShuffle(letters, card.id);
      if (shuffled.map((l) => l.ch).join('') === card.answer && shuffled.length > 1) {
        shuffled = [...shuffled.slice(1), shuffled[0]];
      }
      setTileOrder(shuffled);
      setTypedIds([]);
    } else if (card.format === 'order') {
      let shuffled = deterministicShuffle(card.items, card.id);
      if (shuffled.every((v, i) => v === card.items[i])) {
        shuffled = [...shuffled.slice(1), shuffled[0]];
      }
      setOrderPool(shuffled);
      setRankedItems(saved?.ranked ?? []);
    } else if (card.format === 'logic_grid') {
      setBoard(saved?.board ?? [...card.initialBoard]);
      setMovesUsed(saved?.moves ?? 0);
    }
  }, [card, results]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!card || !shortcutsEnabled) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        playSwipe(soundEnabled);
        onNavigate(1);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        playSwipe(soundEnabled);
        onNavigate(-1);
      } else if (card.format === 'trivia' && !resolved && ['1', '2', '3', '4'].includes(e.key)) {
        handleTriviaPick(Number(e.key) - 1);
      } else if (card.format === 'myth_fact' && !resolved) {
        if (e.key === 'ArrowLeft') handleMythPick(false);
        if (e.key === 'ArrowRight') handleMythPick(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const finishCard = (correct: boolean, detail?: string, snapshot: Partial<CardResult> = {}) => {
    if (resolved || !card) return;
    if (results.has(card)) return;
    const elapsed = Date.now() - cardShownAtRef.current;
    const xpGain = correct ? 15 + streak * 5 : 3;
    const result = { correct, detail, xpGain, picked: pickedOption, board, moves: movesUsed,
      ranked: rankedItems, ...snapshot };
    results.set(card, result);
    setResolved(result);
    onAnswer(card, correct, elapsed);
    if (correct) {
      playCorrect(soundEnabled, streak + 1);
      if (streak + 1 >= 2 || card.format === 'logic_grid' || card.format === 'scramble') {
        const rect = stageRef.current?.getBoundingClientRect();
        burstConfetti(
          rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
          rect ? rect.top + rect.height * 0.35 : window.innerHeight * 0.35,
        );
      }
    } else {
      playWrong(soundEnabled);
    }
  };

  const handleTriviaPick = (idx: number) => {
    if (resolved || !card || card.format !== 'trivia') return;
    playTap(soundEnabled);
    setPickedOption(idx);
    finishCard(idx === card.answerIndex, undefined, { picked: idx });
  };

  const handleMythPick = (guessedFact: boolean) => {
    if (resolved || !card || card.format !== 'myth_fact') return;
    playTap(soundEnabled);
    setDragX(0);
    finishCard(
      guessedFact === card.isFact,
      card.isFact ? 'VERDICT: FACT' : 'VERDICT: MYTH',
    );
  };

  const handleScrambleTap = (id: number) => {
    if (resolved || !card || card.format !== 'scramble') return;
    const tile = tileOrder.find((t) => t.id === id);
    if (!tile || tile.used) return;
    playTap(soundEnabled);
    const nextIds = [...typedIds, id];
    setTypedIds(nextIds);
    setTileOrder((prev) => prev.map((t) => (t.id === id ? { ...t, used: true } : t)));
    if (nextIds.length === card.answer.length) {
      const attempt = nextIds
        .map((tid) => tileOrder.find((t) => t.id === tid)?.ch ?? '')
        .join('');
      if (attempt === card.answer) {
        finishCard(true, `SOLVED: ${card.answer}`);
      } else {
        playWrong(soundEnabled);
        setTimeout(() => {
          setTypedIds([]);
          setTileOrder((prev) => prev.map((t) => ({ ...t, used: false })));
        }, 420);
      }
    }
  };

  const handleScrambleBackspace = () => {
    if (resolved || !typedIds.length) return;
    playTap(soundEnabled);
    const last = typedIds[typedIds.length - 1];
    setTypedIds((prev) => prev.slice(0, -1));
    setTileOrder((prev) => prev.map((t) => (t.id === last ? { ...t, used: false } : t)));
  };

  const handleScrambleShuffle = () => {
    if (resolved) return;
    playTap(soundEnabled);
    setTileOrder((prev) => {
      const copy = [...prev];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    });
  };

  const handleOrderPick = (item: string) => {
    if (resolved || !card || card.format !== 'order') return;
    playTap(soundEnabled);
    if (rankedItems.includes(item)) {
      setRankedItems((prev) => prev.filter((x) => x !== item));
      return;
    }
    const next = [...rankedItems, item];
    setRankedItems(next);
    if (next.length === card.items.length) {
      const isRight = next.every((v, i) => v === card.items[i]);
      finishCard(isRight, undefined, { ranked: next });
    }
  };

  const handleGridTap = (pos: number) => {
    if (resolved || !card || card.format !== 'logic_grid') return;
    playTap(soundEnabled);
    const next = tapGrid(board, card.gridSize, pos);
    const used = movesUsed + 1;
    setBoard(next);
    setMovesUsed(used);
    if (next.every((v) => v === 1)) {
      finishCard(true, `Solved in ${used} tap${used === 1 ? '' : 's'} (par ${card.scrambleMoves})`, { board: next, moves: used });
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!card || card.format !== 'myth_fact' || resolved) return;
    if ((e.target as HTMLElement).closest('button')) return;
    dragStartRef.current = { x: e.clientX, y: e.clientY };
    setIsDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging || !dragStartRef.current) return;
    setDragX(e.clientX - dragStartRef.current.x);
  };

  const handlePointerUp = () => {
    if (!isDragging) return;
    setIsDragging(false);
    if (dragX > 90) {
      handleMythPick(true);
    } else if (dragX < -90) {
      handleMythPick(false);
    } else {
      setDragX(0);
    }
    dragStartRef.current = null;
  };

  const domainMeta = useMemo(() => {
    if (!card) return null;
    if (card.domain === 'custom') {
      return {
        id: 'custom',
        label: customTopic || 'Custom Topic',
        emoji: '✨',
        color: '#A78BFA',
      };
    }
    return DOMAINS.find((d) => d.id === card.domain) ?? {
      id: card.domain,
      label: card.domain,
      emoji: '🎯',
      color: '#38BDF8',
    };
  }, [card, customTopic]);

  if (loading) {
    return (
      <div className="stage-shell">
        <div className="game-card loading-card">
          <div className="spinner" />
          <p className="loading-title">Sparking your feed…</p>
          <p className="loading-sub">Planning → Generating → Verifying → Elo Ranking</p>
        </div>
      </div>
    );
  }

  if (!card) {
    return (
      <div className="stage-shell">
        <div className="game-card empty-card">
          <Sparkles size={32} />
          <h3>Feed complete!</h3>
          <p>Tap below to synthesize a fresh adaptive batch tuned to your new Elo ({userElo}).</p>
          <button className="btn-primary" onClick={onRefreshFeed}>
            Generate Next Batch
          </button>
        </div>
      </div>
    );
  }

  const fmtMeta = FORMAT_META[card.format];
  const expectedP = Math.round(expectedSuccessProb(userElo, card.difficulty) * 100);
  const swipeTilt = card.format === 'myth_fact' ? Math.max(-14, Math.min(14, dragX / 16)) : 0;

  return (
    <div className="stage-shell" ref={stageRef}>
      {/* Progress Dots */}
      <div className="feed-progress">
        {cards.map((c, idx) => (
          <div
            key={c.id}
            className={`progress-pill ${idx === currentIndex ? 'active' : idx < currentIndex ? 'done' : ''}`}
            style={idx === currentIndex ? { background: FORMAT_META[c.format].accent } : undefined}
          />
        ))}
      </div>

      {/* Main Playable Card */}
      <article
        className={`game-card format-${card.format} ${resolved ? (resolved.correct ? 'is-correct' : 'is-wrong') : ''}`}
        style={
          {
            '--card-accent': fmtMeta.accent,
            '--card-glow': fmtMeta.glow,
            transform:
              card.format === 'myth_fact' && (isDragging || dragX !== 0)
                ? `translateX(${dragX}px) rotate(${swipeTilt}deg)`
                : undefined,
            transition: isDragging ? 'none' : 'transform 0.22s ease, border-color 0.2s ease',
          } as React.CSSProperties
        }
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {/* Drag stamps for Myth/Fact */}
        {card.format === 'myth_fact' && Math.abs(dragX) > 28 && !resolved && (
          <div className={`swipe-stamp ${dragX > 0 ? 'fact' : 'myth'}`}>
            {dragX > 0 ? 'FACT' : 'MYTH'}
          </div>
        )}

        {/* Header Row */}
        <div className="card-top">
          <div className="pill-row">
            <span className="format-badge" style={{ color: fmtMeta.accent, borderColor: fmtMeta.accent }}>
              {fmtMeta.label}
            </span>
            {domainMeta && (
              <span className="domain-badge">
                {domainMeta.emoji} {domainMeta.label}
              </span>
            )}
          </div>
          <div className="meta-right">
            <span className="elo-chip" title="Card difficulty Elo & estimated success probability">
              D{card.difficulty} · {expectedP}%
            </span>
            <span className="origin-chip" title="Content origin verified by critic gate">
              <ShieldCheck size={12} />
              {card.origin === 'llm'
                ? 'LLM'
                : card.origin === 'wikipedia'
                  ? 'Wiki'
                  : card.origin === 'procedural'
                    ? 'BFS'
                    : 'Seed'}
            </span>
          </div>
        </div>

        {/* Prompt */}
        <h2 className="card-prompt">{card.prompt}</h2>

        {/* Format-Specific Body */}
        {card.format === 'trivia' && (
          <div className="options-grid">
            {card.options.map((opt, idx) => {
              let cls = 'option-btn';
              if (resolved) {
                if (idx === card.answerIndex) cls += ' correct';
                else if (idx === pickedOption) cls += ' wrong';
                else cls += ' muted';
              }
              return (
                <button
                  key={idx}
                  className={cls}
                  disabled={Boolean(resolved)}
                  onClick={() => handleTriviaPick(idx)}
                >
                  <span className="opt-key">{idx + 1}</span>
                  <span className="opt-text">{opt}</span>
                  {resolved && idx === card.answerIndex && <Check size={16} className="opt-icon" />}
                  {resolved && idx === pickedOption && idx !== card.answerIndex && (
                    <X size={16} className="opt-icon" />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {card.format === 'myth_fact' && (
          <div className="myth-body">
            <div className="swipe-hint-bar">
              <span>← Drag left for MYTH</span>
              <span>Drag right for FACT →</span>
            </div>
            <div className="myth-actions">
              <button
                className={`verdict-btn myth ${resolved && !card.isFact ? 'reveal-right' : ''}`}
                disabled={Boolean(resolved)}
                onClick={() => handleMythPick(false)}
              >
                <X size={18} />
                MYTH
              </button>
              <button
                className={`verdict-btn fact ${resolved && card.isFact ? 'reveal-right' : ''}`}
                disabled={Boolean(resolved)}
                onClick={() => handleMythPick(true)}
              >
                <Check size={18} />
                FACT
              </button>
            </div>
          </div>
        )}

        {card.format === 'scramble' && (
          <ScrambleBody
            card={card}
            tileOrder={tileOrder}
            typedIds={typedIds}
            hintShown={hintShown}
            resolved={Boolean(resolved)}
            onTapTile={handleScrambleTap}
            onBackspace={handleScrambleBackspace}
            onShuffle={handleScrambleShuffle}
            onToggleHint={() => setHintShown((h) => !h)}
            onReveal={() => finishCard(false, `ANSWER: ${card.answer}`)}
          />
        )}

        {card.format === 'order' && (
          <OrderBody
            card={card}
            orderPool={orderPool}
            rankedItems={rankedItems}
            resolved={Boolean(resolved)}
            onPick={handleOrderPick}
            onReset={() => setRankedItems([])}
          />
        )}

        {card.format === 'logic_grid' && (
          <LogicGridBody
            card={card}
            board={board}
            movesUsed={movesUsed}
            resolved={Boolean(resolved)}
            onTap={handleGridTap}
            onReset={() => {
              setBoard([...card.initialBoard]);
              setMovesUsed(0);
            }}
            onGiveUp={() => finishCard(false, 'Target: light all nodes')}
          />
        )}

        {/* Reveal Banner */}
        {resolved && (
          <div className={`feedback-box ${resolved.correct ? 'ok' : 'err'}`}>
            <div className="feedback-head">
              <strong>
                {resolved.correct ? (
                  <>
                    <Zap size={14} /> {resolved.detail || 'Spot on!'}
                  </>
                ) : (
                  <>
                    <HelpCircle size={14} /> {resolved.detail || 'Not quite — check why:'}
                  </>
                )}
              </strong>
              <span className="xp-tag">+{resolved.xpGain} XP</span>
            </div>
            <p className="feedback-text">{card.explanation}</p>
            {card.format === 'order' && !resolved.correct && (
              <div className="order-answer">
                Correct order: {card.items.map((it, i) => `${i + 1}. ${it}`).join(' → ')}
              </div>
            )}
            <div className="feedback-foot">
              <span className="source-label">
                Source: {card.source}
                {card.sourceUrl && (
                  <a href={card.sourceUrl} target="_blank" rel="noreferrer" className="src-link">
                    <ExternalLink size={11} />
                  </a>
                )}
              </span>
              <button
                className="btn-next-inline"
                onClick={() => {
                  playSwipe(soundEnabled);
                  if (currentIndex + 1 >= cards.length) onRefreshFeed();
                  else onNavigate(1);
                }}
              >
                {currentIndex + 1 >= cards.length ? 'New Batch' : 'Next'}
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </article>

      {/* Bottom Feed Controls */}
      <div className="stage-nav">
        <button
          className="nav-circle"
          disabled={currentIndex === 0}
          onClick={() => {
            playSwipe(soundEnabled);
            onNavigate(-1);
          }}
          aria-label="Previous card"
        >
          <ArrowUp size={18} />
        </button>
        <div className="stage-counter">
          <Layers size={14} />
          <span>
            {currentIndex + 1} / {cards.length}
          </span>
        </div>
        <button
          className="nav-circle"
          onClick={() => {
            playSwipe(soundEnabled);
            if (currentIndex + 1 >= cards.length) onRefreshFeed();
            else onNavigate(1);
          }}
          aria-label="Next card"
        >
          <ArrowDown size={18} />
        </button>
      </div>
    </div>
  );
};

const ScrambleBody: React.FC<{
  card: ScrambleCard;
  tileOrder: Array<{ id: number; ch: string; used: boolean }>;
  typedIds: number[];
  hintShown: boolean;
  resolved: boolean;
  onTapTile: (id: number) => void;
  onBackspace: () => void;
  onShuffle: () => void;
  onToggleHint: () => void;
  onReveal: () => void;
}> = ({
  card,
  tileOrder,
  typedIds,
  hintShown,
  resolved,
  onTapTile,
  onBackspace,
  onShuffle,
  onToggleHint,
  onReveal,
}) => {
  const letters = card.answer.split('');
  return (
    <div className="scramble-body">
      <div className="answer-slots">
        {letters.map((ch, idx) => {
          const pickedId = typedIds[idx];
          const picked = tileOrder.find((t) => t.id === pickedId);
          return (
            <div
              key={idx}
              className={`slot-box ${resolved ? 'revealed' : picked ? 'filled' : ''}`}
            >
              {resolved ? ch : picked?.ch ?? ''}
            </div>
          );
        })}
      </div>

      {hintShown && !resolved && <p className="hint-strip">💡 {card.hint}</p>}

      {!resolved && (
        <>
          <div className="tile-bank">
            {tileOrder.map((t) => (
              <button
                key={t.id}
                className={`letter-tile ${t.used ? 'used' : ''}`}
                disabled={t.used}
                onClick={() => onTapTile(t.id)}
              >
                {t.ch}
              </button>
            ))}
          </div>
          <div className="scramble-tools">
            <button className="mini-btn" onClick={onBackspace} disabled={!typedIds.length}>
              <Delete size={14} /> Undo
            </button>
            <button className="mini-btn" onClick={onShuffle}>
              <Shuffle size={14} /> Shuffle
            </button>
            <button className="mini-btn" onClick={onToggleHint}>
              <Lightbulb size={14} /> Hint
            </button>
            <button className="mini-btn subtle" onClick={onReveal}>
              Reveal
            </button>
          </div>
        </>
      )}
    </div>
  );
};

const OrderBody: React.FC<{
  card: OrderCard;
  orderPool: string[];
  rankedItems: string[];
  resolved: boolean;
  onPick: (item: string) => void;
  onReset: () => void;
}> = ({ orderPool, rankedItems, resolved, onPick, onReset }) => (
  <div className="order-body">
    <p className="helper-note">Tap items in sequence from 1st to 4th:</p>
    <div className="order-grid">
      {orderPool.map((item) => {
        const rank = rankedItems.indexOf(item);
        const picked = rank !== -1;
        return (
          <button
            key={item}
            className={`order-item ${picked ? 'picked' : ''}`}
            disabled={resolved}
            onClick={() => onPick(item)}
          >
            <span className="rank-dot">{picked ? rank + 1 : '·'}</span>
            <span>{item}</span>
          </button>
        );
      })}
    </div>
    {!resolved && rankedItems.length > 0 && (
      <button className="mini-btn subtle" onClick={onReset}>
        <RotateCcw size={13} /> Clear Order
      </button>
    )}
  </div>
);

const LogicGridBody: React.FC<{
  card: LogicGridCard;
  board: number[];
  movesUsed: number;
  resolved: boolean;
  onTap: (pos: number) => void;
  onReset: () => void;
  onGiveUp: () => void;
}> = ({ card, board, movesUsed, resolved, onTap, onReset, onGiveUp }) => {
  const [hintBoard, setHintBoard] = useState<number[] | null>(null);
  const hint = hintBoard === board ? solveGrid(board, card.gridSize)?.[0] : undefined;
  const lit = board.filter((v) => v === 1).length;
  return (
    <div className="logic-body">
      <div className="logic-meta">
        <span>
          Nodes lit: <strong>{lit}/{board.length}</strong>
        </span>
        <span>
          Taps: <strong>{movesUsed}</strong> (par {card.scrambleMoves})
        </span>
      </div>
      <div
        className="logic-grid"
        style={{ gridTemplateColumns: `repeat(${card.gridSize}, 1fr)` }}
      >
        {board.map((val, idx) => (
          <button
            key={idx}
            className={`logic-cell ${val === 1 ? 'on' : 'off'}`}
            disabled={resolved}
            onClick={() => onTap(idx)}
            aria-label={`Grid cell ${idx + 1} ${val === 1 ? 'on' : 'off'}`}
          />
        ))}
      </div>
      {hint !== undefined && !resolved && (
        <p role="status">Try row {Math.floor(hint / card.gridSize) + 1}, column {hint % card.gridSize + 1}.</p>
      )}
      {!resolved && (
        <div className="scramble-tools">
          <button className="mini-btn" onClick={() => setHintBoard(board)}>
            <Lightbulb size={13} /> Hint
          </button>
          <button className="mini-btn" onClick={onReset}>
            <RotateCcw size={13} /> Reset
          </button>
          <button className="mini-btn subtle" onClick={onGiveUp}>
            Skip
          </button>
        </div>
      )}
    </div>
  );
};
