import React, { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { DOMAINS } from '../engine/contentEngine';

const QUICK_CUSTOM = ['Formula 1', 'ISRO Chandrayaan', 'Chess', 'Anime', 'Quantum Computing', 'Coffee'];

interface InterestDrawerProps {
  open: boolean;
  selected: string[];
  customTopic: string;
  onClose: () => void;
  onApply: (interests: string[], customTopic: string) => void;
}

export const InterestDrawer: React.FC<InterestDrawerProps> = ({
  open,
  selected,
  customTopic,
  onClose,
  onApply,
}) => {
  const [draftInterests, setDraftInterests] = useState<string[]>(selected);
  const [draftCustom, setDraftCustom] = useState<string>(customTopic);

  useEffect(() => {
    if (open) {
      setDraftInterests(selected);
      setDraftCustom(customTopic);
    }
  }, [open, selected, customTopic]);

  if (!open) return null;

  const toggle = (id: string) => {
    setDraftInterests((prev) =>
      prev.includes(id)
        ? prev.length > 1
          ? prev.filter((x) => x !== id)
          : prev
        : [...prev, id],
    );
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-card" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <h3>Tune your Spark Feed</h3>
            <p>Pick categories or type any niche interest — grounded via Wikipedia or BYOK LLM.</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <label className="field-label" htmlFor="custom-topic-input">
          Custom free-text interest (optional)
        </label>
        <div className="custom-input-wrap">
          <Sparkles size={15} className="input-icon" />
          <input
            id="custom-topic-input"
            type="text"
            placeholder="e.g. Formula 1 pit strategy, 90s Bollywood, CRISPR..."
            value={draftCustom}
            onChange={(e) => setDraftCustom(e.target.value)}
            maxLength={60}
          />
          {draftCustom && (
            <button className="clear-inline" onClick={() => setDraftCustom('')}>
              <X size={14} />
            </button>
          )}
        </div>
        <div className="quick-chips">
          {QUICK_CUSTOM.map((q) => (
            <button
              key={q}
              className={`quick-chip ${draftCustom === q ? 'active' : ''}`}
              onClick={() => setDraftCustom(draftCustom === q ? '' : q)}
            >
              {q}
            </button>
          ))}
        </div>

        <div className="field-label">Mix curated interests ({draftInterests.length} selected)</div>
        <div className="domain-grid">
          {DOMAINS.map((d) => {
            const active = draftInterests.includes(d.id);
            return (
              <button
                key={d.id}
                className={`domain-tile ${active ? 'active' : ''}`}
                style={active ? { borderColor: d.color, boxShadow: `0 0 0 1px ${d.color}40 inset` } : undefined}
                onClick={() => toggle(d.id)}
              >
                <span className="dom-emoji">{d.emoji}</span>
                <span>{d.label}</span>
              </button>
            );
          })}
        </div>

        <div className="drawer-foot">
          <button
            className="btn-secondary"
            onClick={() => setDraftInterests(DOMAINS.map((d) => d.id))}
          >
            Select All
          </button>
          <button
            className="btn-primary"
            onClick={() => {
              onApply(draftInterests, draftCustom.trim());
              onClose();
            }}
          >
            <Sparkles size={15} /> Spark New Feed
          </button>
        </div>
      </div>
    </div>
  );
};
