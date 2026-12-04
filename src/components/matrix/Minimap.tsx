'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { ALL_ROADS, NODES, SHARD_POSITIONS, WORLD_LIMIT, type NodeId } from '@/game/config';
import type { MatrixWorld } from '@/game/engine';

const VIEW = 70; // world units from the centre to the edge of the minimap

interface MinimapProps {
  world: RefObject<MatrixWorld | null>;
  visited: NodeId[];
  size: number;
}

/** Top-down radar: traces, nodes (filled once visited), loose shards and the player. */
const Minimap = ({ world, visited, size }: MinimapProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const visitedRef = useRef(visited);
  visitedRef.current = visited;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const k = size / (VIEW * 2);
    const at = (v: number) => (v + VIEW) * k;

    const draw = () => {
      const state = world.current?.getMinimapState();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      ctx.strokeStyle = 'rgba(61, 255, 139, 0.16)';
      ctx.lineWidth = 1;
      ctx.strokeRect(at(-WORLD_LIMIT), at(-WORLD_LIMIT), WORLD_LIMIT * 2 * k, WORLD_LIMIT * 2 * k);

      ctx.strokeStyle = 'rgba(61, 255, 139, 0.42)';
      ctx.lineWidth = 1.2;
      ctx.lineJoin = 'round';
      for (const road of ALL_ROADS) {
        ctx.beginPath();
        road.forEach(([x, z], i) => (i === 0 ? ctx.moveTo(at(x), at(z)) : ctx.lineTo(at(x), at(z))));
        ctx.stroke();
      }

      if (state) {
        ctx.fillStyle = 'rgba(216, 255, 230, 0.8)';
        SHARD_POSITIONS.forEach(([x, z], i) => {
          if (!state.taken[i]) ctx.fillRect(at(x) - 1, at(z) - 1, 2, 2);
        });
      }

      for (const node of NODES) {
        const done = visitedRef.current.includes(node.id);
        ctx.beginPath();
        ctx.arc(at(node.x), at(node.z), size > 130 ? 4.5 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = done ? node.color : '#020807';
        ctx.fill();
        ctx.strokeStyle = node.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      if (state) {
        // Agents: red, and blinking while they are on the player's trail.
        const blink = Math.floor(performance.now() / 180) % 2 === 0;
        for (const agent of state.agents) {
          ctx.fillStyle = agent.chasing && blink ? '#ffffff' : '#ff3b3b';
          ctx.beginPath();
          ctx.arc(at(agent.x), at(agent.z), agent.chasing ? 3 : 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (state) {
        ctx.save();
        ctx.translate(at(state.x), at(state.z));
        ctx.rotate(-state.heading);
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = '#3dff8b';
        ctx.shadowBlur = 6;
        ctx.beginPath();
        ctx.moveTo(0, 6);
        ctx.lineTo(4, -4);
        ctx.lineTo(0, -1.5);
        ctx.lineTo(-4, -4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    };

    draw();
    const timer = window.setInterval(draw, 90);
    return () => window.clearInterval(timer);
  }, [size, world]);

  return <canvas ref={canvasRef} style={{ width: size, height: size }} className="block" aria-hidden />;
};

export default Minimap;
