import React, { useEffect, useRef, useState } from 'react';
import { GuideTopicId, USER_GUIDES } from '../../content/userGuides';
import { GuideVisual } from './GuideVisual';

interface Props {
  open: boolean;
  topicId: GuideTopicId;
  onClose: () => void;
}

export const ContextualGuideDrawer: React.FC<Props> = ({
  open,
  topicId,
  onClose,
}) => {
  const [cardIndexByTopic, setCardIndexByTopic] = useState<
    Partial<Record<GuideTopicId, number>>
  >({});
  const panelRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const topic = USER_GUIDES[topicId];
  const totalCards = topic.cards.length;
  const rawIdx = cardIndexByTopic[topicId] ?? 0;
  const activeCardIdx = Math.max(0, Math.min(totalCards - 1, rawIdx));
  const activeCard = topic.cards[activeCardIdx];

  const goToCard = (idx: number) => {
    const clamped = Math.max(0, Math.min(totalCards - 1, idx));
    setCardIndexByTopic((prev) => ({ ...prev, [topicId]: clamped }));
  };

  useEffect(() => {
    if (open) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      window.requestAnimationFrame(() => {
        closeBtnRef.current?.focus();
      });
      return;
    }

    if (previousFocusRef.current) {
      previousFocusRef.current.focus();
      previousFocusRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (!panelRef.current?.contains(document.activeElement)) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToCard(activeCardIdx - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToCard(activeCardIdx + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, activeCardIdx, totalCards, topicId, onClose]);

  if (!open || !activeCard) return null;

  return (
    <div className="pz-guide-backdrop" onClick={onClose}>
      <aside
        ref={panelRef}
        className="pz-guide-drawer"
        role="dialog"
        aria-modal="false"
        aria-labelledby="pz-guide-topic-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pz-guide-head">
          <div>
            <div className="pz-eyebrow">
              CONTEXTUAL HELP · {topic.contextLabel.toUpperCase()}
            </div>
            <h3 id="pz-guide-topic-title">{topic.title}</h3>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            className="pz-close"
            onClick={onClose}
            aria-label="Close contextual help"
            title="Close"
          >
            ×
          </button>
        </div>

        <div className="pz-guide-body">
          <article
            key={activeCard.id}
            className="pz-guide-card"
            aria-live="polite"
          >
            <div className="pz-guide-card-head">
              <span className="pz-guide-card-num">
                {activeCardIdx + 1} OF {totalCards}
              </span>
              <h4>{activeCard.title}</h4>
            </div>

            {activeCard.visualId && (
              <GuideVisual
                visualId={activeCard.visualId}
                caption={activeCard.visualCaption}
              />
            )}

            <p className="pz-guide-explanation">{activeCard.explanation}</p>

            {activeCard.actionHint && (
              <div className="pz-guide-takeaway">
                <strong>Tip:</strong> {activeCard.actionHint}
              </div>
            )}
          </article>
        </div>

        <nav className="pz-guide-foot" aria-label="Contextual help card navigation">
          <button
            type="button"
            className="pz-btn pz-btn-sm"
            disabled={activeCardIdx === 0}
            onClick={() => goToCard(activeCardIdx - 1)}
          >
            ← Previous
          </button>

          <div className="pz-guide-dots" role="group" aria-label="Card progress">
            {topic.cards.map((card, idx) => {
              const isActive = idx === activeCardIdx;
              return (
                <button
                  key={card.id}
                  type="button"
                  className={`pz-guide-dot-btn ${isActive ? 'is-active' : ''}`}
                  onClick={() => goToCard(idx)}
                  aria-label={`Card ${idx + 1} of ${totalCards}: ${card.title}`}
                  aria-current={isActive ? 'step' : undefined}
                  title={card.title}
                >
                  <span className="pz-guide-dot" aria-hidden="true" />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="pz-btn pz-btn-sm pz-btn-primary"
            disabled={activeCardIdx >= totalCards - 1}
            onClick={() => goToCard(activeCardIdx + 1)}
          >
            Next →
          </button>
        </nav>
      </aside>
    </div>
  );
};
