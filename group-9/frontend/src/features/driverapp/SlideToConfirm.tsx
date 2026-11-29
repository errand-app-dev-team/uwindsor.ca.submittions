import { useEffect, useRef, useState } from 'react';

interface Props {
  label: string;
  onConfirm: () => Promise<void> | void;
  tone?: 'purple' | 'green';
  disabled?: boolean;
}

const DONE_AT = 0.86; // drag this far (of the track) to confirm

/*
  Drag the knob to the end to confirm, like a delivery app. Pressing Enter or Space on the
  knob confirms too, so it works without a pointer.
*/
export default function SlideToConfirm({ label, onConfirm, tone = 'purple', disabled }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLButtonElement>(null);
  const start = useRef<{ x: number; max: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  // A new step: start over.
  useEffect(() => {
    setOffset(0);
    setBusy(false);
  }, [label]);

  const maxOffset = () => {
    const t = track.current?.getBoundingClientRect().width ?? 0;
    const k = knob.current?.getBoundingClientRect().width ?? 0;
    return Math.max(1, t - k - 8);
  };

  async function confirm() {
    if (busy || disabled) return;
    setBusy(true);
    setOffset(maxOffset());
    try {
      await onConfirm();
    } catch {
      setOffset(0);
      setBusy(false);
    }
  }

  function down(e: React.PointerEvent) {
    if (busy || disabled) return;
    start.current = { x: e.clientX - offset, max: maxOffset() };
    setDragging(true);
    (e.target as Element).setPointerCapture(e.pointerId);
  }

  function move(e: React.PointerEvent) {
    if (!start.current) return;
    setOffset(Math.min(start.current.max, Math.max(0, e.clientX - start.current.x)));
  }

  function up() {
    if (!start.current) return;
    const done = offset / start.current.max >= DONE_AT;
    start.current = null;
    setDragging(false);
    if (done) confirm();
    else setOffset(0);
  }

  const progress = offset / maxOffset();

  return (
    <div ref={track} className={`sl sl--${tone}${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}${disabled ? ' is-disabled' : ''}`}>
      <span className="sl-fill" style={{ width: `calc(${offset}px + 56px)` }} aria-hidden="true" />
      <span className="sl-label" style={{ opacity: 1 - Math.min(1, progress * 1.6) }}>
        {label}
      </span>
      <button
        ref={knob}
        type="button"
        className="sl-knob"
        style={{ transform: `translateX(${offset}px)` }}
        aria-label={`${label}: slide or press Enter`}
        disabled={disabled}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            confirm();
          }
        }}
      >
        {busy ? (
          <span className="sl-spin" aria-hidden="true" />
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 6l6 6-6 6" />
          </svg>
        )}
      </button>
    </div>
  );
}
