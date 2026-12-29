import React from 'react';
import {
  CheckCircle2,
  Cpu,
  Globe,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { FORMAT_META } from './CardStage';
import type { LLMSettings, PipelineTrace } from '../types';

interface EngineViewProps {
  trace: PipelineTrace | null;
  settings: LLMSettings;
  onUpdateSettings: (next: LLMSettings) => void;
  onRefreshFeed: () => void;
}

export const EngineView: React.FC<EngineViewProps> = ({
  trace,
  settings,
  onUpdateSettings,
  onRefreshFeed,
}) => {
  return (
    <div className="panel-view">
      <div className="panel-header">
        <div>
          <h2>4-Stage Pipeline Inspector</h2>
          <p>Exact runtime trace of the last feed batch — separated into Plan, Generate, Verify, and Rank.</p>
        </div>
        <button className="btn-secondary" onClick={onRefreshFeed}>
          <RefreshCw size={14} /> Re-run Feed
        </button>
      </div>

      {trace && (
        <>
          <div className="trace-banner">
            <span className={`mode-pill mode-${trace.mode}`}>
              {trace.mode === 'llm'
                ? 'LIVE BYOK LLM'
                : trace.mode === 'wikipedia'
                  ? 'LIVE WIKIPEDIA RAG'
                  : 'INSTANT ENGINE'}
            </span>
            <span className="mono">{trace.providerLabel}</span>
            <span className="mono accent">{trace.latencyMs} ms</span>
            <span className="mono muted">{trace.timestamp}</span>
          </div>

          {trace.note && <div className="trace-note">{trace.note}</div>}

          <div className="pipeline-grid">
            <div className="stage-card">
              <div className="stage-num">01 · PLAN</div>
              <div className="stage-stat">Elo {trace.stage1TargetElo}</div>
              <p>
                {trace.stage1CustomTopic
                  ? `Custom: "${trace.stage1CustomTopic}" + `
                  : ''}
                {trace.stage1Interests.length} topic{trace.stage1Interests.length === 1 ? '' : 's'}
              </p>
              <span className="stage-foot mono">Avoid list: {trace.stage1AvoidCount} seen IDs</span>
            </div>

            <div className="stage-card">
              <div className="stage-num">02 · GENERATE</div>
              <div className="stage-stat">{trace.stage2Candidates}</div>
              <p>Raw candidate drafts merged with BFS-verified Logic Pulse puzzles.</p>
              <span className="stage-foot mono">Strict JSON schema</span>
            </div>

            <div className="stage-card">
              <div className="stage-num">03 · VERIFY &amp; DEDUP</div>
              <div className="stage-stat">
                {trace.stage3Verified - trace.stage3DedupDropped} unique
              </div>
              <p>
                {trace.stage3Verified} verified ({trace.stage3Repaired} auto-repaired) ·{' '}
                {trace.stage3Rejected} rejected · {trace.stage3DedupDropped} Jaccard dupes dropped
              </p>
              <span className="stage-foot mono">Leak, bias, XSS &amp; dup gate</span>
            </div>

            <div className="stage-card">
              <div className="stage-num">04 · ADAPTIVE RANK</div>
              <div className="stage-stat">{trace.stage4Selected} cards</div>
              <p>Greedy scheduler targeting ~68% success prob with zero adjacent format repeats.</p>
              <span className="stage-foot mono">Flow-state interleaver</span>
            </div>
          </div>

          {/* Interleaved Format Strip */}
          <div className="sub-card">
            <h3>Active Feed Interleaving Sequence</h3>
            <div className="interleave-strip">
              {trace.stage4Formats.map((fmt, idx) => (
                <div
                  key={idx}
                  className="interleave-chip"
                  style={{ borderColor: FORMAT_META[fmt].accent, color: FORMAT_META[fmt].accent }}
                >
                  <span className="mono">#{idx + 1}</span>
                  <strong>{FORMAT_META[fmt].badge}</strong>
                </div>
              ))}
            </div>
          </div>

          {/* Reject log */}
          <div className="sub-card">
            <h3>
              {trace.stage3RejectLog.length ? (
                <>
                  <ShieldAlert size={16} /> Gate Rejections ({trace.stage3RejectLog.length})
                </>
              ) : (
                <>
                  <ShieldCheck size={16} /> Critic Gate Clean Pass
                </>
              )}
            </h3>
            {trace.stage3RejectLog.length === 0 ? (
              <p className="muted-p">
                <CheckCircle2 size={14} className="inline-ok" /> Every candidate in this batch cleared schema,
                answer-leak, option-length balance, source-grounding, and prompt-injection checks.
              </p>
            ) : (
              <ul className="reject-list">
                {trace.stage3RejectLog.map((entry, idx) => (
                  <li key={idx}>
                    <span className="mono">{entry.id}</span> ({entry.format}) →{' '}
                    <span className="reason-tags">{entry.reasons.join(', ')}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {/* BYOK Settings */}
      <div className="sub-card settings-card">
        <h3>
          <Cpu size={16} /> Generation Mode &amp; BYOK LLM (Optional)
        </h3>
        <p className="muted-p">
          Works immediately with <strong>zero key</strong> using the verified seed corpus + live Wikipedia
          grounding. Add your own free-tier key below to run the live 4-stage LLM pipeline directly from
          your browser. The selected provider receives your key. Reloading or switching providers clears it.
        </p>

        <div className="settings-grid">
          <div className="field-block">
            <label htmlFor="llm-provider">Provider</label>
            <select
              id="llm-provider"
              value={settings.provider}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  apiKey: '',
                  provider: e.target.value as LLMSettings['provider'],
                })
              }
            >
              <option value="gemini">Google Gemini (gemini-2.5-flash)</option>
              <option value="groq">Groq (llama-3.3-70b-versatile)</option>
              <option value="openai">OpenAI (gpt-4o-mini)</option>
            </select>
          </div>

          <div className="field-block">
            <label htmlFor="llm-key">
              <KeyRound size={12} /> API Key (browser-only)
            </label>
            <input
              id="llm-key" autoComplete="off"
              type="password"
              placeholder="Leave blank for zero-key Instant + Wikipedia mode"
              value={settings.apiKey}
              onChange={(e) => onUpdateSettings({ ...settings, apiKey: e.target.value })}
            />
          </div>
        </div>

        <div className="toggle-row">
          <button
            className={`toggle-pill ${settings.useWikipediaForCustom ? 'on' : ''}`}
            onClick={() =>
              onUpdateSettings({
                ...settings,
                useWikipediaForCustom: !settings.useWikipediaForCustom,
              })
            }
          >
            <Globe size={14} />
            Live Wikipedia grounding for custom topics: {settings.useWikipediaForCustom ? 'ON' : 'OFF'}
          </button>

          <button
            className={`toggle-pill ${settings.soundEnabled ? 'on' : ''}`}
            onClick={() =>
              onUpdateSettings({ ...settings, soundEnabled: !settings.soundEnabled })
            }
          >
            {settings.soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
            Sound SFX: {settings.soundEnabled ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>
    </div>
  );
};
