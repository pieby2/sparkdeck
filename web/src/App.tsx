import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Flame,
  FlaskConical,
  Play,
  SlidersHorizontal,
  Sparkles,
  User,
  Zap,
} from 'lucide-react';
import { CardStage, type CardResult } from './components/CardStage';
import { EngineView } from './components/EngineView';
import { EvalLabView } from './components/EvalLabView';
import { InterestDrawer } from './components/InterestDrawer';
import { ProfileView } from './components/ProfileView';
import { DOMAINS, generateSparkFeed, updateElo } from './engine/contentEngine';
import type { LLMSettings, PipelineTrace, SparkCard, TelemetryEvent } from './types';

type Tab = 'play' | 'engine' | 'evals' | 'profile';

const STORAGE_KEY = 'sparkdeck_state_v1';
const SETTINGS_KEY = 'sparkdeck_settings_v1';

interface SavedState {
  elo: number;
  xp: number;
  streak: number;
  bestStreak: number;
  interests: string[];
  customTopic: string;
  seenIds: string[];
  events: TelemetryEvent[];
}

function loadState(): SavedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as SavedState;
  } catch {
    // ignore corrupt localStorage
  }
  return {
    elo: 1200,
    xp: 0,
    streak: 0,
    bestStreak: 0,
    interests: ['cricket', 'space', 'ai_tech', 'bollywood'],
    customTopic: '',
    seenIds: [],
    events: [],
  };
}

function loadSettings(): LLMSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      return {
        provider: ['groq', 'openai'].includes(saved.provider) ? saved.provider : 'gemini',
        soundEnabled: saved.soundEnabled !== false,
        useWikipediaForCustom: saved.useWikipediaForCustom !== false,
        apiKey: '',
      };
    }
  } catch {
    // ignore
  }
  return {
    provider: 'gemini',
    apiKey: '',
    useWikipediaForCustom: true,
    soundEnabled: true,
  };
}

export const App: React.FC = () => {
  const [tab, setTab] = useState<Tab>('play');
  const [state, setState] = useState<SavedState>(loadState);
  const [settings, setSettings] = useState<LLMSettings>(loadSettings);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const results = useRef(new WeakMap<SparkCard, CardResult>());
  const pending = useRef<AbortController | null>(null);
  const [cards, setCards] = useState<SparkCard[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [trace, setTrace] = useState<PipelineTrace | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }, [state]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, apiKey: undefined }));
    } catch {
      // ignore
    }
  }, [settings]);

  const buildFeed = useCallback(
    async (
      interests: string[],
      customTopic: string,
      elo: number,
      seenArr: string[],
      curSettings: LLMSettings,
      recentPrompts: string[],
    ) => {
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      setLoading(true);
      try {
        const res = await generateSparkFeed({
          signal: controller.signal,
          selectedInterests: interests,
          customTopic,
          userElo: elo,
          seenIds: new Set(seenArr),
          recentPrompts,
          count: 10,
          settings: curSettings,
        });
        if (controller.signal.aborted) return;
        setCards(res.cards);
        setTrace(res.trace);
        setCurrentIndex(0);
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error('Feed generation failed', error);
          setCards([]);
          setTrace(null);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [],
  );

  // Initial feed generation
  useEffect(() => {
    buildFeed(
      state.interests,
      state.customTopic,
      state.elo,
      state.seenIds,
      settings,
      [],
    );
    return () => pending.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleApplyInterests = (nextInterests: string[], nextCustom: string) => {
    setState((prev) => ({
      ...prev,
      interests: nextInterests,
      customTopic: nextCustom,
    }));
    buildFeed(nextInterests, nextCustom, state.elo, state.seenIds, settings, []);
    setTab('play');
  };

  const handleRefresh = () => {
    buildFeed(
      state.interests,
      state.customTopic,
      state.elo,
      state.seenIds,
      settings,
      cards.slice(0, 6).map((c) => c.prompt),
    );
  };

  const handleAnswer = (card: SparkCard, correct: boolean, responseMs: number) => {
    setState((prev) => {
      const nextElo = updateElo(prev.elo, card.difficulty, correct);
      const nextStreak = correct ? prev.streak + 1 : 0;
      const gain = correct ? 15 + prev.streak * 5 : 3;
      const ev: TelemetryEvent = {
        cardId: card.id,
        domain: card.domain,
        format: card.format,
        difficulty: card.difficulty,
        correct,
        responseMs,
        eloBefore: prev.elo,
        eloAfter: nextElo,
        origin: card.origin ?? 'seed',
        timestamp: new Date().toISOString(),
      };
      return {
        ...prev,
        elo: nextElo,
        xp: prev.xp + gain,
        streak: nextStreak,
        bestStreak: Math.max(prev.bestStreak, nextStreak),
        seenIds: prev.seenIds.includes(card.id) ? prev.seenIds : [...prev.seenIds, card.id],
        events: [...prev.events.slice(-199), ev],
      };
    });
  };

  const handleReset = () => {
    const fresh: SavedState = {
      elo: 1200,
      xp: 0,
      streak: 0,
      bestStreak: 0,
      interests: ['cricket', 'space', 'ai_tech', 'bollywood'],
      customTopic: '',
      seenIds: [],
      events: [],
    };
    setState(fresh);
    buildFeed(fresh.interests, '', fresh.elo, [], settings, []);
  };

  const activeLabels = state.interests
    .map((id) => DOMAINS.find((d) => d.id === id))
    .filter(Boolean);

  return (
    <div className="app-shell">
      <div className="ambient-glow glow-a" aria-hidden="true" />
      <div className="ambient-glow glow-b" aria-hidden="true" />

      {/* Top Navigation */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Sparkles size={18} />
          </div>
          <div>
            <h1>SparkDeck</h1>
            <span className="brand-sub">AI Content Engine</span>
          </div>
        </div>

        <nav className="desktop-nav" aria-label="Primary">
          <button className={tab === 'play' ? 'active' : ''} onClick={() => setTab('play')}>
            <Play size={14} /> Play
          </button>
          <button className={tab === 'engine' ? 'active' : ''} onClick={() => setTab('engine')}>
            <Activity size={14} /> Engine
          </button>
          <button className={tab === 'evals' ? 'active' : ''} onClick={() => setTab('evals')}>
            <FlaskConical size={14} /> Evals
          </button>
          <button className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}>
            <User size={14} /> Profile
          </button>
        </nav>

        <div className="stat-bar">
          <span className="hud-chip" title="Live Elo Rating">
            <Zap size={13} /> {state.elo}
          </span>
          <span className="hud-chip streak" title="Active Streak">
            <Flame size={13} /> {state.streak}
          </span>
          <button className="tune-btn" onClick={() => setDrawerOpen(true)}>
            <SlidersHorizontal size={14} />
            <span>Interests</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="main-content">
        {tab === 'play' && (
          <>
            {/* Compact Interest Strip */}
            <div className="interest-strip">
              {state.customTopic && (
                <button className="strip-chip custom" onClick={() => setDrawerOpen(true)}>
                  ✨ {state.customTopic}
                </button>
              )}
              {activeLabels.map((d) => (
                <button
                  key={d!.id}
                  className="strip-chip"
                  onClick={() => setDrawerOpen(true)}
                >
                  {d!.emoji} {d!.label}
                </button>
              ))}
              <button className="strip-chip add" onClick={() => setDrawerOpen(true)}>
                + Customize
              </button>
            </div>

            <div className="play-layout">
              <CardStage
                key={currentIndex}
                results={results.current}
                shortcutsEnabled={!drawerOpen && !loading}
                cards={cards}
                currentIndex={currentIndex}
                userElo={state.elo}
                streak={state.streak}
                soundEnabled={settings.soundEnabled}
                onAnswer={handleAnswer}
                onNavigate={(delta) =>
                  setCurrentIndex((prev) => Math.max(0, Math.min(cards.length - 1, prev + delta)))
                }
                onRefreshFeed={handleRefresh}
                loading={loading}
                customTopic={state.customTopic}
              />

              {/* Compact desktop side telemetry card */}
              <aside className="side-inspector">
                <div className="side-head">
                  <span className="live-dot" />
                  <strong>Live Engine Pulse</strong>
                </div>
                {trace ? (
                  <div className="side-stats">
                    <div>
                      <span>Mode</span>
                      <strong className="mono">
                        {trace.mode === 'llm'
                          ? 'BYOK LLM'
                          : trace.mode === 'wikipedia'
                            ? 'Wiki RAG'
                            : 'Instant'}
                      </strong>
                    </div>
                    <div>
                      <span>Unique / Dropped</span>
                      <strong className="mono">
                        {trace.stage3Verified - trace.stage3DedupDropped} /{' '}
                        {trace.stage3Rejected + trace.stage3DedupDropped}
                      </strong>
                    </div>
                    <div>
                      <span>Latency</span>
                      <strong className="mono">{trace.latencyMs} ms</strong>
                    </div>
                    <div>
                      <span>XP Total</span>
                      <strong className="mono">{state.xp}</strong>
                    </div>
                  </div>
                ) : null}
                <p className="side-note">
                  Built by <strong>Prakhar Pragyan Chaubey</strong> for dubdub&apos;s AI Engineer
                  Intern role — zero-key playable feed + reproducible Python eval harness.
                </p>
                <div className="side-links">
                  <button className="link-pill" onClick={() => setTab('engine')}>
                    Inspect Pipeline →
                  </button>
                  <button className="link-pill" onClick={() => setTab('evals')}>
                    View Benchmarks →
                  </button>
                </div>
              </aside>
            </div>
          </>
        )}

        {tab === 'engine' && (
          <EngineView
            trace={trace}
            settings={settings}
            onUpdateSettings={setSettings}
            onRefreshFeed={handleRefresh}
          />
        )}

        {tab === 'evals' && <EvalLabView />}

        {tab === 'profile' && (
          <ProfileView
            elo={state.elo}
            xp={state.xp}
            streak={state.streak}
            bestStreak={state.bestStreak}
            events={state.events}
            onReset={handleReset}
          />
        )}
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="mobile-nav" aria-label="Mobile Navigation">
        <button className={tab === 'play' ? 'active' : ''} onClick={() => setTab('play')}>
          <Play size={18} />
          <span>Play</span>
        </button>
        <button className={tab === 'engine' ? 'active' : ''} onClick={() => setTab('engine')}>
          <Activity size={18} />
          <span>Engine</span>
        </button>
        <button className={tab === 'evals' ? 'active' : ''} onClick={() => setTab('evals')}>
          <FlaskConical size={18} />
          <span>Evals</span>
        </button>
        <button className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}>
          <User size={18} />
          <span>Profile</span>
        </button>
      </nav>

      <InterestDrawer
        open={drawerOpen}
        selected={state.interests}
        customTopic={state.customTopic}
        onClose={() => setDrawerOpen(false)}
        onApply={handleApplyInterests}
      />
    </div>
  );
};

export default App;
