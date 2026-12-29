import React from 'react';
import { Award, Clock, Download, Flame, RotateCcw, TrendingUp } from 'lucide-react';
import { FORMAT_META } from './CardStage';
import type { CardFormat, TelemetryEvent } from '../types';

interface ProfileViewProps {
  elo: number;
  xp: number;
  streak: number;
  bestStreak: number;
  events: TelemetryEvent[];
  onReset: () => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  elo,
  xp,
  streak,
  bestStreak,
  events,
  onReset,
}) => {
  const total = events.length;
  const correct = events.filter((e) => e.correct).length;
  const accuracy = total ? ((correct / total) * 100).toFixed(1) : '—';
  const avgMs = total
    ? (events.reduce((a, b) => a + b.responseMs, 0) / total / 1000).toFixed(1)
    : '—';

  const formatStats = (Object.keys(FORMAT_META) as CardFormat[]).map((fmt) => {
    const sub = events.filter((e) => e.format === fmt);
    const ok = sub.filter((e) => e.correct).length;
    return {
      fmt,
      total: sub.length,
      pct: sub.length ? Math.round((ok / sub.length) * 100) : 0,
    };
  });

  const exportTelemetry = () => {
    const blob = new Blob([JSON.stringify({ elo, xp, bestStreak, events }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sparkdeck-telemetry-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Sparkline points
  const eloSeries = [1200, ...events.map((e) => e.eloAfter)].slice(-30);
  const minE = Math.min(...eloSeries) - 20;
  const maxE = Math.max(...eloSeries) + 20;
  const w = 480;
  const h = 120;

  return (
    <div className="panel-view">
      <div className="panel-header">
        <div>
          <h2>Player Telemetry &amp; Mastery</h2>
          <p>Live local session signals powering SparkDeck&apos;s adaptive Elo ranker.</p>
        </div>
        <div className="btn-group">
          <button className="btn-secondary" onClick={exportTelemetry} disabled={!total}>
            <Download size={14} /> Export JSON
          </button>
          <button className="btn-secondary danger" onClick={onReset}>
            <RotateCcw size={14} /> Reset
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">
            <TrendingUp size={12} /> Live Elo Rating
          </span>
          <strong className="kpi-val">{elo}</strong>
          <span className="kpi-sub">Starts at 1200</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">
            <Award size={12} /> XP / Accuracy
          </span>
          <strong className="kpi-val">{xp} XP</strong>
          <span className="kpi-sub">
            {total ? `${accuracy}% (${correct}/${total})` : 'Play a card to track'}
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">
            <Flame size={12} /> Current / Best Streak
          </span>
          <strong className="kpi-val">
            {streak} / {bestStreak}
          </strong>
          <span className="kpi-sub">Consecutive solves</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">
            <Clock size={12} /> Avg Think Time
          </span>
          <strong className="kpi-val">{avgMs === '—' ? '—' : `${avgMs}s`}</strong>
          <span className="kpi-sub">Across {total} attempts</span>
        </div>
      </div>

      <div className="sub-card">
        <h3>Recent Elo Curve</h3>
        <svg viewBox={`0 0 ${w} ${h}`} className="svg-chart">
          {[minE + 20, Math.round((minE + maxE) / 2), maxE - 20].map((tick) => {
            const y = h - 14 - ((tick - minE) / Math.max(1, maxE - minE)) * (h - 28);
            return (
              <g key={tick}>
                <line
                  x1="36"
                  x2={w - 10}
                  y1={y}
                  y2={y}
                  stroke="rgba(255,255,255,0.08)"
                  strokeDasharray="4 4"
                />
                <text x="30" y={y + 3} textAnchor="end" fill="#94A3B8" fontSize="9">
                  {tick}
                </text>
              </g>
            );
          })}
          <path
            d={eloSeries
              .map((v, i) => {
                const x =
                  eloSeries.length === 1
                    ? (38 + w - 10) / 2
                    : 38 + (i / (eloSeries.length - 1)) * (w - 50);
                const y = h - 14 - ((v - minE) / Math.max(1, maxE - minE)) * (h - 28);
                return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
              })
              .join(' ')}
            fill="none"
            stroke="#38BDF8"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          {eloSeries.map((v, i) => {
            const x =
              eloSeries.length === 1
                ? (38 + w - 10) / 2
                : 38 + (i / (eloSeries.length - 1)) * (w - 50);
            const y = h - 14 - ((v - minE) / Math.max(1, maxE - minE)) * (h - 28);
            return <circle key={i} cx={x} cy={y} r="3" fill="#38BDF8" />;
          })}
        </svg>
      </div>

      <div className="sub-card">
        <h3>Format Mastery Breakdown</h3>
        <div className="mastery-list">
          {formatStats.map((fs) => (
            <div key={fs.fmt} className="mastery-row">
              <div className="mastery-head">
                <span style={{ color: FORMAT_META[fs.fmt].accent }}>{FORMAT_META[fs.fmt].label}</span>
                <span className="mono">
                  {fs.total ? `${fs.pct}% (${fs.total})` : 'Not played yet'}
                </span>
              </div>
              <div className="bar-track">
                <div
                  className="bar-fill"
                  style={{
                    width: `${fs.total ? Math.max(4, fs.pct) : 0}%`,
                    background: FORMAT_META[fs.fmt].accent,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
