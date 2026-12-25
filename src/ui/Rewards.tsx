/**
 * Rewards: the missions in hand, and the looks that energy buys. Choosing a
 * look tries it on the live tunnel behind the panel; nothing is bought until
 * the button in the footer is pressed.
 */

import { ArrowLeft, Check, Lock, Orbit, Sparkles, Target, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { STREAKS, THEMES, type LookKind } from '../config/Looks';
import { missionViews, ownsLook, type Progress } from '../progress/Progress';
import { hexToCss } from '../utils/Color';
import { formatNumber } from '../utils/MathUtils';
import { MissionList } from './MissionList';
import { Modal } from './Modal';

interface RewardsProps {
  progress: Progress;
  onPreview: (kind: LookKind, id: string) => void;
  /** Buys the look, or puts it on if it is already owned. */
  onChoose: (kind: LookKind, id: string) => void;
  onBack: () => void;
  onHover: () => void;
}

type Tab = 'missions' | LookKind;

const TABS: readonly { id: Tab; label: string; Icon: typeof Target }[] = [
  { id: 'missions', label: 'Missions', Icon: Target },
  { id: 'theme', label: 'Tunnels', Icon: Orbit },
  { id: 'streak', label: 'Streaks', Icon: Sparkles },
];

interface Look {
  id: string;
  name: string;
  price: number;
  swatch: string;
}

const LOOKS: Readonly<Record<LookKind, readonly Look[]>> = {
  theme: THEMES.map(({ id, name, price, palettes }) => {
    // One band per phase of a run: the tunnel's light over its obstacles.
    const band = 100 / palettes.length;
    const stops = (tone: (i: number) => number): string =>
      palettes
        .map((_, i) => `${hexToCss(tone(i))} ${i * band}% ${(i + 1) * band}%`)
        .join(', ');
    return {
      id,
      name,
      price,
      swatch: `linear-gradient(90deg, ${stops((i) => palettes[i]!.environment)}) top / 100% 62% no-repeat, linear-gradient(90deg, ${stops((i) => palettes[i]!.obstaclePrimary)}) bottom / 100% 38% no-repeat`,
    };
  }),
  streak: STREAKS.map(({ id, name, price, colours, rainbow }) => ({
    id,
    name,
    price,
    swatch: rainbow
      ? 'linear-gradient(90deg, #ff4a5a, #ffd24a, #3dffa0, #38cfff, #b46aff)'
      : colours
        ? `linear-gradient(90deg, ${hexToCss(colours[0])}, ${hexToCss(colours[1])})`
        : 'linear-gradient(90deg, #44505e, #c4e2ff)',
  })),
};

export function Rewards({ progress, onPreview, onChoose, onBack, onHover }: RewardsProps): JSX.Element {
  const backRef = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<Tab>('missions');
  const [selected, setSelected] = useState<Record<LookKind, string>>({
    theme: progress.theme,
    streak: progress.streak,
  });

  useEffect(() => {
    backRef.current?.focus({ preventScroll: true });
  }, []);

  const selectTab = (next: Tab): void => {
    setTab(next);
    // Each tab starts from what the player has on.
    setSelected({ theme: progress.theme, streak: progress.streak });
    onPreview('theme', progress.theme);
  };

  const equipped = tab === 'theme' ? progress.theme : progress.streak;
  const look = tab === 'missions' ? null : LOOKS[tab].find((item) => item.id === selected[tab])!;
  const owned = look !== null && tab !== 'missions' && ownsLook(progress, tab, look.id);
  const missing = look ? Math.max(0, look.price - progress.energy) : 0;

  return (
    <Modal
      title="Rewards"
      aside={
        <p className="balance">
          <Zap size={20} strokeWidth={0} fill="currentColor" aria-hidden="true" />
          <strong>{formatNumber(progress.energy)}</strong> energy
        </p>
      }
      backdrop="menu"
      size="md"
      onClose={onBack}
      closeLabel="Close rewards"
      className="modal--rewards"
      footer={
        <div className={look ? 'modal__actions' : undefined}>
          <button
            ref={backRef}
            type="button"
            className={look ? 'button button--secondary' : 'button button--primary button--block'}
            onClick={onBack}
            onMouseEnter={onHover}
          >
            <ArrowLeft size={20} strokeWidth={2} aria-hidden="true" />
            Back
          </button>
          {look && tab !== 'missions' && (
            <button
              type="button"
              className="button button--primary"
              disabled={look.id === equipped || (!owned && missing > 0)}
              onClick={() => onChoose(tab, look.id)}
              onMouseEnter={onHover}
            >
              {look.id === equipped ? (
                'In use'
              ) : owned ? (
                'Use'
              ) : missing > 0 ? (
                `${formatNumber(missing)} more needed`
              ) : (
                <>
                  Unlock
                  <Zap size={18} strokeWidth={0} fill="currentColor" aria-hidden="true" />
                  {formatNumber(look.price)}
                </>
              )}
            </button>
          )}
        </div>
      }
    >
      <div className="tabs" role="tablist" aria-label="Rewards sections">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            className="tabs__tab"
            onClick={() => selectTab(id)}
            onMouseEnter={onHover}
          >
            <Icon size={18} strokeWidth={2} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div
        className="tab-panel"
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        key={tab}
      >
        {tab === 'missions' ? (
          <>
            <MissionList missions={missionViews(progress)} />
            <p className="tip">
              Finished missions are replaced with harder ones that pay more. Green cells in the
              tunnel are energy too. The big ones sit close to an obstacle&apos;s edge. Every fifth
              cell you catch pays a bonus.
            </p>
          </>
        ) : (
          <div className="looks" role="group" aria-label={tab === 'theme' ? 'Tunnels' : 'Streaks'}>
            {LOOKS[tab].map((item) => {
              const has = ownsLook(progress, tab, item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  className="look"
                  aria-pressed={selected[tab] === item.id}
                  onClick={() => {
                    setSelected((current) => ({ ...current, [tab]: item.id }));
                    onPreview(tab, item.id);
                  }}
                  onMouseEnter={onHover}
                >
                  <span
                    className={`look__swatch look__swatch--${tab}`}
                    style={{ '--swatch': item.swatch } as CSSProperties}
                    aria-hidden="true"
                  />
                  <span className="look__name">{item.name}</span>
                  <span className="look__state">
                    {item.id === equipped ? (
                      <>
                        <Check size={14} strokeWidth={3} aria-hidden="true" /> In use
                      </>
                    ) : has ? (
                      'Unlocked'
                    ) : (
                      <>
                        <Lock size={13} strokeWidth={2.5} aria-hidden="true" />
                        {formatNumber(item.price)}
                        <span className="visually-hidden"> energy to unlock</span>
                      </>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
