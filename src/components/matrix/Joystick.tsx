'use client';

import { useRef, useState } from 'react';

const REACH = 44; // px the knob can travel from the centre

/** On-screen stick for touch devices. Reports a vector in [-1, 1] on both axes. */
const Joystick = ({ onMove }: { onMove: (x: number, y: number) => void }) => {
  const baseRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });

  const update = (clientX: number, clientY: number) => {
    const rect = baseRef.current?.getBoundingClientRect();
    if (!rect) return;
    let dx = clientX - (rect.left + rect.width / 2);
    let dy = clientY - (rect.top + rect.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > REACH) {
      dx = (dx / len) * REACH;
      dy = (dy / len) * REACH;
    }
    setKnob({ x: dx, y: dy });
    onMove(dx / REACH, dy / REACH);
  };

  const release = () => {
    pointerRef.current = null;
    setKnob({ x: 0, y: 0 });
    onMove(0, 0);
  };

  return (
    <div
      ref={baseRef}
      className="mx-stick"
      onPointerDown={(e) => {
        e.preventDefault();
        pointerRef.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        update(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (pointerRef.current === e.pointerId) update(e.clientX, e.clientY);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      aria-hidden
    >
      <div className="mx-stick-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
    </div>
  );
};

export default Joystick;
