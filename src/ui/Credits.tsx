/**
 * Credits. Original work; no third-party intellectual property is referenced.
 */

import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { CRAZYGAMES } from '../config/Platform';
import { MUSIC_THEMES } from '../config/MusicThemes';
import { Modal } from './Modal';

interface CreditsProps {
  onBack: () => void;
  onHover: () => void;
}

const BUILT_WITH = ['Three.js', 'React', 'TypeScript', 'Vite', 'Web Audio', 'Lucide icons'];

export function Credits({ onBack, onHover }: CreditsProps): JSX.Element {
  const backRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    backRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <Modal
      title="Credits"
      eyebrow="TURBINE RUSH v1.0"
      backdrop="menu"
      size="md"
      onClose={onBack}
      closeLabel="Close credits"
      footer={
        <button
          ref={backRef}
          type="button"
          className="button button--primary button--block"
          onClick={onBack}
          onMouseEnter={onHover}
        >
          <ArrowLeft size={20} strokeWidth={2} aria-hidden="true" />
          Back
        </button>
      }
    >
      <div className="credits-lead">
        <span className="credits-lead__role">Created by</span>
        <strong className="credits-lead__name">Parth Bargoojar</strong>
      </div>

      <p className="body-text">
        Every shape, texture, sound and note is made by code while you play. There are no image,
        model or audio files{CRAZYGAMES ? '.' : ', so the whole game works offline.'}
      </p>

      <section className="settings-section">
        <h3 className="section-title">Soundtrack</h3>
        <ul className="tracks">
          {MUSIC_THEMES.map(({ id, name, bpm }) => (
            <li key={id}>
              <span className="tracks__name">{name}</span>
              <span className="tracks__tempo">
                {bpm[0]}–{bpm[1]} BPM
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="settings-section">
        <h3 className="section-title">Built with</h3>
        <p className="built-with">{BUILT_WITH.join(' · ')}</p>
      </section>

      {/* On CrazyGames the address belongs to their page, not to the game. */}
      {!CRAZYGAMES && (
        <p className="tip">
          Add <code>?seed=</code> and any word to the address to fly the same course every time.
        </p>
      )}
    </Modal>
  );
}
