'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { coreStack, projects, site, skillGroups } from '@/data/profile';
import { NODES, NODE_BY_ID, SHARD_POSITIONS, type NodeId } from '@/game/config';
import { MatrixWorld, type CombatState } from '@/game/engine';
import { GameAudio } from '@/game/audio';
import Minimap from './Minimap';
import Joystick from './Joystick';
import { PANEL_TITLES, PanelContent } from './Panels';
import './matrix.css';

const SAVE_KEY = 'cotneo-matrix-v1';
const ARROWS = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];

interface Save {
  visited: NodeId[];
  shards: number[];
  muted: boolean;
  /** Agents hunt the player unless this was switched off. */
  agents: boolean;
}

function loadSave(): Save {
  const empty: Save = { visited: [], shards: [], muted: false, agents: true };
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return empty;
    const data = JSON.parse(raw) as Partial<Save>;
    return {
      visited: Array.isArray(data.visited) ? data.visited.filter((id): id is NodeId => id in NODE_BY_ID) : [],
      shards: Array.isArray(data.shards)
        ? data.shards.filter((i) => Number.isInteger(i) && i >= 0 && i < SHARD_POSITIONS.length)
        : [],
      muted: data.muted === true,
      agents: data.agents !== false,
    };
  } catch {
    return empty;
  }
}

function storeSave(save: Save): void {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    /* private mode — progress simply is not kept */
  }
}

const cssVar = (color: string) => ({ '--c': color }) as CSSProperties;

const MatrixGame = () => {
  const mountRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<MatrixWorld | null>(null);
  const audioRef = useRef<GameAudio | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const visitedRef = useRef<NodeId[]>([]);
  const mutedRef = useRef(false);
  const panelRef = useRef<NodeId | null>(null);
  const finalePending = useRef(false);
  const enteredRef = useRef(false);
  const toastTimer = useRef(0);

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [phase, setPhase] = useState<'boot' | 'play'>('boot');
  const [near, setNear] = useState<NodeId | null>(null);
  const [panel, setPanel] = useState<NodeId | null>(null);
  const [visited, setVisited] = useState<NodeId[]>([]);
  const [shardCount, setShardCount] = useState(0);
  const [muted, setMuted] = useState(false);
  const [toast, setToast] = useState<{ text: string; color: string } | null>(null);
  const [warping, setWarping] = useState(false);
  const [finale, setFinale] = useState(false);
  const [showHelp, setShowHelp] = useState(true);
  const [codeView, setCodeView] = useState(true);
  const [combat, setCombat] = useState<CombatState>({
    health: 100,
    focus: 1,
    traced: false,
    downed: 0,
    ammo: 30,
    reloading: false,
    slow: false,
    held: 0,
  });
  const [agentsOn, setAgentsOn] = useState(true);
  const [down, setDown] = useState(false);
  const agentsRef = useRef(true);
  const [compact, setCompact] = useState(false);
  const [objective, setObjective] = useState<{ id: NodeId; distance: number; arrow: string } | null>(null);

  const say = useCallback((text: string, color = '#3dff8b') => {
    setToast({ text, color });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const persist = useCallback(() => {
    const taken = worldRef.current?.getMinimapState().taken ?? [];
    storeSave({
      visited: visitedRef.current,
      shards: taken.flatMap((t, i) => (t ? [i] : [])),
      muted: mutedRef.current,
      agents: agentsRef.current,
    });
  }, []);

  const openPanel = useCallback(
    (id: NodeId) => {
      const world = worldRef.current;
      if (!world) return;
      panelRef.current = id;
      setPanel(id);
      setFinale(false);
      world.setInputEnabled(false);
      const wide = window.innerWidth >= 1024;
      world.setFocus(id, wide ? Math.min(600, window.innerWidth * 0.46) / window.innerWidth : 0);
      audioRef.current?.open();
      if (!visitedRef.current.includes(id)) {
        visitedRef.current = [...visitedRef.current, id];
        setVisited(visitedRef.current);
        world.setVisited(id);
        persist();
        if (visitedRef.current.length === NODES.length) finalePending.current = true;
      }
    },
    [persist],
  );

  const closePanel = useCallback(() => {
    const world = worldRef.current;
    if (!panelRef.current) return;
    panelRef.current = null;
    setPanel(null);
    world?.setFocus(null);
    world?.setInputEnabled(true);
    if (finalePending.current) {
      finalePending.current = false;
      setFinale(true);
      audioRef.current?.fanfare();
    } else {
      audioRef.current?.close();
    }
  }, []);

  const warp = useCallback(
    (id: NodeId) => {
      const world = worldRef.current;
      if (!world || warping) return;
      setWarping(true);
      setFinale(false);
      audioRef.current?.warp();
      world.setInputEnabled(false);
      window.setTimeout(() => {
        world.warpTo(id);
        openPanel(id);
      }, 230);
      window.setTimeout(() => setWarping(false), 560);
    },
    [openPanel, warping],
  );

  const toggleMute = useCallback(() => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
    audioRef.current?.setMuted(mutedRef.current);
    persist();
  }, [persist]);

  const toggleAgents = useCallback(() => {
    agentsRef.current = !agentsRef.current;
    setAgentsOn(agentsRef.current);
    worldRef.current?.setAgentsEnabled(agentsRef.current);
    persist();
  }, [persist]);

  /** Flip between the rain-soaked city and the code it is made of. */
  const setView = useCallback((code: boolean) => {
    const world = worldRef.current;
    if (!world || world.codeView === code) return;
    world.setCodeView(code);
    setCodeView(code);
    audioRef.current?.shift(!code);
    audioRef.current?.setReal(!code);
  }, []);

  const enter = useCallback(() => {
    if (!worldRef.current || enteredRef.current) return;
    enteredRef.current = true;
    audioRef.current?.start();
    audioRef.current?.setMuted(mutedRef.current);
    worldRef.current.enter();
    setPhase('play');
    // The city resolves out of the code a moment after the camera starts to fall.
    window.setTimeout(() => setView(false), 700);
    window.setTimeout(() => setShowHelp(false), 18000);
  }, [setView]);

  // Keep the engine callbacks pointing at the latest handlers without rebuilding the world.
  const handlers = useRef({ openPanel, say, persist });
  handlers.current = { openPanel, say, persist };

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let cancelled = false;
    const save = loadSave();
    visitedRef.current = save.visited;
    mutedRef.current = save.muted;
    agentsRef.current = save.agents;
    setAgentsOn(save.agents);
    setVisited(save.visited);
    setShardCount(save.shards.length);
    setMuted(save.muted);

    const audio = new GameAudio();
    audioRef.current = audio;
    const quality = new URLSearchParams(window.location.search).get('q');

    MatrixWorld.create(
      mount,
      {
        onNear: (id) => {
          setNear(id);
          if (id) audio.near();
        },
        onAccess: (id) => handlers.current.openPanel(id),
        onThunder: () => audio.thunder(),
        onCombat: setCombat,
        onSound: (sound) => audio.play(sound),
        onPlayerDown: () => {
          setDown(true);
          window.setTimeout(() => setDown(false), 1900);
        },
        onShard: (collected, total) => {
          setShardCount(collected);
          audio.shard(collected);
          handlers.current.persist();
          if (collected === total) {
            worldRef.current?.setAura(true);
            audio.fanfare();
            handlers.current.say(`root access — all ${total} shards recovered`, '#ffffff');
          }
        },
      },
      {
        visited: save.visited,
        shards: save.shards,
        projectCount: projects.length,
        skillLevels: skillGroups.map((group) => group.skills.filter((skill) => skill.level === 'Production').length),
        core: coreStack,
        agents: save.agents,
        quality: quality === null ? undefined : Number(quality),
      },
    )
      .then((world) => {
        if (cancelled) {
          world.dispose();
          return;
        }
        worldRef.current = world;
        // ?debug exposes the world on window, for automated play-throughs.
        if (new URLSearchParams(window.location.search).has('debug')) {
          (window as unknown as { __mx?: MatrixWorld }).__mx = world;
        }
        if (save.shards.length === SHARD_POSITIONS.length) world.setAura(true);
        setStatus('ready');
      })
      .catch((error) => {
        console.error('[matrix] could not start the 3D world', error);
        if (!cancelled) setStatus('error');
      });

    const onVisibility = () => (document.hidden ? audio.suspend() : audio.resume());
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(toastTimer.current);
      worldRef.current?.dispose();
      worldRef.current = null;
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  // Layout breakpoint for the minimap.
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const apply = () => setCompact(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);

  // Keyboard shortcuts that belong to the interface rather than to the world.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Escape') {
        if (panelRef.current) closePanel();
        else setFinale(false);
        return;
      }
      if (phase !== 'play') {
        if (e.code === 'Enter' && status === 'ready') enter();
        return;
      }
      if (e.code === 'KeyM') toggleMute();
      if (e.code === 'KeyP') toggleAgents();
      if (e.code === 'KeyV' && worldRef.current) setView(!worldRef.current.codeView);
      const digit = /^Digit([1-7])$/.exec(e.code);
      if (digit) warp(NODES[Number(digit[1]) - 1].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closePanel, enter, phase, setView, status, toggleAgents, toggleMute, warp]);

  // "Next node" pointer in the HUD.
  useEffect(() => {
    if (phase !== 'play') return;
    const tick = () => {
      const state = worldRef.current?.getMinimapState();
      if (!state) return;
      let best: { id: NodeId; distance: number; arrow: string } | null = null;
      for (const node of NODES) {
        if (visitedRef.current.includes(node.id)) continue;
        const dx = node.x - state.x;
        const dz = node.z - state.z;
        const distance = Math.hypot(dx, dz);
        if (!best || distance < best.distance) {
          const octant = Math.round(Math.atan2(dz, dx) / (Math.PI / 4));
          best = { id: node.id, distance, arrow: ARROWS[(octant + 8) % 8] };
        }
      }
      setObjective(best);
    };
    tick();
    const timer = window.setInterval(tick, 300);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (panel) closeRef.current?.focus();
  }, [panel]);

  useEffect(() => {
    audioRef.current?.setSlow(combat.slow);
  }, [combat.slow]);

  const nearNode = near ? NODE_BY_ID[near] : null;
  const panelNode = panel ? NODE_BY_ID[panel] : null;
  const panelIndex = panel ? NODES.findIndex((n) => n.id === panel) : -1;
  const prevNode = panelIndex >= 0 ? NODES[(panelIndex + NODES.length - 1) % NODES.length] : null;
  const nextNode = panelIndex >= 0 ? NODES[(panelIndex + 1) % NODES.length] : null;
  const objectiveNode = objective ? NODE_BY_ID[objective.id] : null;
  const allVisited = visited.length === NODES.length;

  return (
    <div className="mx-root">
      <div ref={mountRef} className="absolute inset-0" />
      <div className="mx-vignette" aria-hidden />

      {/* Plain-HTML outline of the same content, for crawlers and screen readers. */}
      <div className="sr-only">
        <h1>Matrix CV — a playable version of {site.name}&apos;s portfolio</h1>
        <p>{site.tagline}</p>
        <ul>
          {NODES.map((node) => (
            <li key={node.id}>
              <a href={node.id === 'cv' ? '/cv.pdf' : `/#${node.id}`}>{node.label}</a>
            </li>
          ))}
        </ul>
      </div>

      {status === 'error' && (
        <div className="mx-center">
          <div className="mx-card max-w-md text-center">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-signal">signal lost</p>
            <p className="mt-3 text-lg font-semibold text-white">This browser could not start WebGL.</p>
            <p className="mt-2 text-sm text-mist">The same content is on the classic site, no 3D required.</p>
            <Link href="/" className="mx-primary mt-6 inline-flex">
              Open the classic site →
            </Link>
          </div>
        </div>
      )}

      {phase === 'boot' && status !== 'error' && (
        <div className="mx-center mx-boot">
          <div className="mx-card w-full max-w-xl">
            <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-mist">
              cotneo.com<span className="text-accent"> / </span>matrix
            </p>
            <h1 className="mx-title mt-3">CV://MATRIX</h1>
            <p className="mt-3 text-[15px] leading-relaxed text-fog">
              A playable CV. Walk the map, step on a glowing pad, and read that part of{' '}
              <span className="text-white">{site.name}</span>&apos;s story — {site.title.toLowerCase()}.
            </p>

            <div className="mt-5 space-y-1 font-mono text-xs text-mist">
              <p className="mx-line" style={{ animationDelay: '0.15s' }}>
                <span className="text-accent">&gt;</span> uplink ............ ok
              </p>
              <p className="mx-line" style={{ animationDelay: '0.5s' }}>
                <span className="text-accent">&gt;</span> profile ........... furkan_akar.cv
              </p>
              <p className="mx-line" style={{ animationDelay: '0.85s' }}>
                <span className="text-accent">&gt;</span> construct ......... {NODES.length} nodes · {SHARD_POSITIONS.length} shards
              </p>
              <p className="mx-line" style={{ animationDelay: '1.2s' }}>
                <span className="text-accent">&gt;</span> status ............{' '}
                {status === 'ready' ? <span className="text-accent">ready</span> : <span className="animate-pulse">compiling…</span>}
              </p>
            </div>

            <div className="mt-5">
              <p className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-mist">core stack</p>
              <ul className="mx-core mt-2">
                {coreStack.map((skill) => (
                  <li key={skill.name} title={skill.detail}>
                    {skill.name}
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button type="button" className="mx-primary" onClick={enter} disabled={status !== 'ready'} autoFocus>
                <span aria-hidden>▶</span> Jack in
              </button>
              <button type="button" className="mx-ghost" onClick={toggleMute} aria-pressed={!muted}>
                sound: {muted ? 'off' : 'on'}
              </button>
              <Link href="/" className="ml-auto font-mono text-xs text-mist underline-offset-4 hover:text-accent hover:underline">
                classic site →
              </Link>
            </div>

            <dl className="mx-keys mx-coarse mt-6">
              <div>
                <dt>
                  <kbd>stick</kbd>
                </dt>
                <dd>move — push to the rim to sprint</dd>
              </div>
              <div>
                <dt>
                  <kbd>tap</kbd>
                </dt>
                <dd>walk there · pinch to zoom</dd>
              </div>
              <div>
                <dt>
                  <kbd>pad</kbd>
                </dt>
                <dd>step on a glowing pad to open that section</dd>
              </div>
              <div>
                <dt>
                  <kbd>chips</kbd>
                </dt>
                <dd>or jump straight to a section from the top bar</dd>
              </div>
              <div>
                <dt>
                  <kbd>fight</kbd>
                </dt>
                <dd>strike and focus buttons sit under your right thumb</dd>
              </div>
            </dl>
            <dl className="mx-keys mx-desktop mt-6">
              <div>
                <dt>
                  <kbd>W</kbd>
                  <kbd>A</kbd>
                  <kbd>S</kbd>
                  <kbd>D</kbd>
                </dt>
                <dd>move · hold Shift to sprint</dd>
              </div>
              <div>
                <dt>
                  <kbd>E</kbd>
                </dt>
                <dd>access a node — or just step on its pad</dd>
              </div>
              <div>
                <dt>
                  <kbd>mouse</kbd>
                </dt>
                <dd>aim and fire · right button strikes · <kbd>R</kbd> reloads</dd>
              </div>
              <div>
                <dt>
                  <kbd>Q</kbd>
                </dt>
                <dd>hold to slow time</dd>
              </div>
              <div>
                <dt>
                  <kbd>C</kbd>
                </dt>
                <dd>hold to stop bullets in the air</dd>
              </div>
              <div>
                <dt>
                  <kbd>Space</kbd>
                </dt>
                <dd>dodge — nothing can touch you mid-lean</dd>
              </div>
              <div>
                <dt>
                  <kbd>1</kbd>–<kbd>7</kbd>
                </dt>
                <dd>jump straight to a section</dd>
              </div>
              <div>
                <dt>
                  <kbd>V</kbd>
                </dt>
                <dd>see the code the city is made of</dd>
              </div>
            </dl>
            <p className="mt-4 text-[13px] leading-relaxed text-mist">
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#ff5252]">agents</span> patrol the ring
              road and slip most bullets — shoot when they stop to aim, or get close and use your fists. Plazas are safe ground.
              Just here for the CV? Press <kbd>P</kbd> and they leave you alone.
            </p>
            {visited.length > 0 && (
              <p className="mt-4 font-mono text-[11px] text-mist">
                saved run found — {visited.length}/{NODES.length} nodes, {shardCount}/{SHARD_POSITIONS.length} shards
              </p>
            )}
          </div>
        </div>
      )}

      {phase === 'play' && (
        <>
          <header className={`mx-top${panel ? ' has-panel' : ''}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="pointer-events-auto flex items-center gap-2.5">
                <Link href="/" className="mx-ghost" aria-label="Back to cotneo.com">
                  ← <span className="hidden sm:inline">cotneo.com</span>
                </Link>
                <span className="hidden font-mono text-[11px] tracking-[0.22em] text-accent min-[480px]:inline">CV://MATRIX</span>
              </div>
              <div className="pointer-events-auto flex items-center gap-2">
                <span className="mx-stat" title="Sections visited">
                  <span className="hidden sm:inline">nodes </span>
                  <span className="sm:hidden" aria-hidden>
                    ◎{' '}
                  </span>
                  <b>{visited.length}</b>/{NODES.length}
                </span>
                <span className="mx-stat" title="Data shards collected">
                  <span className="hidden sm:inline">shards </span>
                  <span className="sm:hidden" aria-hidden>
                    ◆{' '}
                  </span>
                  <b>{shardCount}</b>/{SHARD_POSITIONS.length}
                </span>
                <button
                  type="button"
                  className="mx-ghost"
                  onClick={toggleMute}
                  aria-pressed={!muted}
                  aria-label={muted ? 'Sound is off' : 'Sound is on'}
                  title="Toggle sound (M)"
                >
                  <span className="hidden sm:inline">sound </span>
                  <span className="sm:hidden" aria-hidden>
                    ♪{' '}
                  </span>
                  {muted ? 'off' : 'on'}
                </button>
                <button
                  type="button"
                  className={`mx-ghost mx-agents${agentsOn ? ' is-on' : ''}`}
                  onClick={toggleAgents}
                  aria-pressed={agentsOn}
                  title="Agents hunt you while this is on (P)"
                >
                  <span className="hidden md:inline">agents {agentsOn ? 'on' : 'off'}</span>
                  <span className="md:hidden" aria-hidden>
                    {agentsOn ? '☠' : '☮'}
                  </span>
                </button>
                <button
                  type="button"
                  className={`mx-ghost${codeView ? ' is-on' : ''}`}
                  onClick={() => setView(!codeView)}
                  aria-pressed={codeView}
                  title="See the code the city is made of (V)"
                >
                  <span className="hidden sm:inline">code view</span>
                  <span className="sm:hidden" aria-hidden>
                    {'</>'}
                  </span>
                </button>
                <button
                  type="button"
                  className="mx-ghost mx-desktop"
                  onClick={() => setShowHelp((v) => !v)}
                  aria-pressed={showHelp}
                  title="Controls"
                >
                  ?
                </button>
              </div>
            </div>

            <nav className="mx-chips" aria-label="Jump to a section">
              {NODES.map((node, i) => {
                const done = visited.includes(node.id);
                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => warp(node.id)}
                    className={`mx-chip${done ? ' is-done' : ''}${near === node.id || panel === node.id ? ' is-here' : ''}`}
                    style={cssVar(node.color)}
                    title={`${node.landmark} — press ${i + 1}`}
                  >
                    <span className="mx-chip-dot" aria-hidden />
                    <span className="opacity-60">{node.index}</span>
                    {node.label}
                    {done && <span aria-label="visited">✓</span>}
                  </button>
                );
              })}
            </nav>
          </header>

          {toast && (
            <p className="mx-toast" style={cssVar(toast.color)} role="status">
              {toast.text}
            </p>
          )}

          <div className={`mx-map ${compact ? 'is-compact' : ''}`}>
            <Minimap world={worldRef} visited={visited} size={compact ? 104 : 172} />
          </div>

          {showHelp && !panel && (
            <dl className="mx-keys mx-help mx-desktop">
              <div>
                <dt>
                  <kbd>WASD</kbd>
                </dt>
                <dd>move</dd>
              </div>
              <div>
                <dt>
                  <kbd>Shift</kbd>
                </dt>
                <dd>sprint</dd>
              </div>
              <div>
                <dt>
                  <kbd>E</kbd>
                </dt>
                <dd>access node</dd>
              </div>
              <div>
                <dt>
                  <kbd>click</kbd>
                </dt>
                <dd>walk there</dd>
              </div>
              <div>
                <dt>
                  <kbd>1–7</kbd>
                </dt>
                <dd>jump to section</dd>
              </div>
              <div>
                <dt>
                  <kbd>V</kbd>
                </dt>
                <dd>code view</dd>
              </div>
              <div>
                <dt>
                  <kbd>mouse</kbd>
                </dt>
                <dd>aim · fire</dd>
              </div>
              <div>
                <dt>
                  <kbd>F</kbd>
                </dt>
                <dd>strike</dd>
              </div>
              <div>
                <dt>
                  <kbd>Q</kbd>
                </dt>
                <dd>slow time</dd>
              </div>
              <div>
                <dt>
                  <kbd>C</kbd>
                </dt>
                <dd>stop bullets</dd>
              </div>
              <div>
                <dt>
                  <kbd>Space</kbd>
                </dt>
                <dd>dodge</dd>
              </div>
            </dl>
          )}

          {!panel && (
            <div className="mx-touch">
              <Joystick onMove={(x, y) => worldRef.current?.setJoystick(x, y)} />
            </div>
          )}

          {combat.traced && !panel && (
            <p className="mx-traced" role="status">
              <b>traced</b> — break line of sight or reach a plaza
            </p>
          )}

          {!panel && (
            <div className="mx-touch mx-actions">
              <div className="mx-action-row">
                <button
                  type="button"
                  className="mx-action is-small"
                  onPointerDown={() => worldRef.current?.setSlow(true)}
                  onPointerUp={() => worldRef.current?.setSlow(false)}
                  onPointerCancel={() => worldRef.current?.setSlow(false)}
                  onPointerLeave={() => worldRef.current?.setSlow(false)}
                  aria-label="Hold to slow time"
                >
                  slow
                </button>
                <button
                  type="button"
                  className="mx-action is-small"
                  onPointerDown={() => worldRef.current?.setHalt(true)}
                  onPointerUp={() => worldRef.current?.setHalt(false)}
                  onPointerCancel={() => worldRef.current?.setHalt(false)}
                  onPointerLeave={() => worldRef.current?.setHalt(false)}
                  aria-label="Hold to stop bullets"
                >
                  stop
                </button>
                <button type="button" className="mx-action is-small" onPointerDown={() => worldRef.current?.dodge()} aria-label="Dodge">
                  dodge
                </button>
              </div>
              <div className="mx-action-row">
                <button type="button" className="mx-action" onPointerDown={() => worldRef.current?.strike()} aria-label="Strike">
                  strike
                </button>
                <button
                  type="button"
                  className="mx-action is-fire"
                  onPointerDown={() => worldRef.current?.setFiring(true)}
                  onPointerUp={() => worldRef.current?.setFiring(false)}
                  onPointerCancel={() => worldRef.current?.setFiring(false)}
                  onPointerLeave={() => worldRef.current?.setFiring(false)}
                  aria-label="Hold to fire"
                >
                  fire
                </button>
              </div>
            </div>
          )}

          {!panel && !finale && (
            <div className="mx-bottom">
              <div className={`mx-vitals${combat.health < 35 ? ' is-low' : ''}`} aria-label={`Signal ${combat.health} percent`}>
                <span className="mx-vital-label">signal</span>
                <span className="mx-bar">
                  <span style={{ width: `${combat.health}%` }} />
                </span>
                <span className="mx-vital-label">focus</span>
                <span className="mx-bar is-focus">
                  <span style={{ width: `${combat.focus * 100}%` }} />
                </span>
                {agentsOn && (
                  <span className={`mx-ammo${combat.reloading ? ' is-reloading' : ''}`} aria-label={combat.reloading ? 'Reloading' : `${combat.ammo} rounds`}>
                    {combat.reloading ? 'reload' : String(combat.ammo).padStart(2, '0')}
                    <i aria-hidden>/30</i>
                  </span>
                )}
                {combat.held > 0 && <span className="mx-vital-label mx-held">{combat.held} held</span>}
                {combat.downed > 0 && <span className="mx-vital-label mx-kills">agents ×{combat.downed}</span>}
              </div>
              {nearNode ? (
                <button type="button" className="mx-prompt" style={cssVar(nearNode.color)} onClick={() => worldRef.current?.interact()}>
                  <kbd className="mx-desktop">E</kbd>
                  <span className="text-mist">access</span>
                  <b>
                    {nearNode.index} / {nearNode.label}
                  </b>
                  <span className="hidden text-mist sm:inline">— {nearNode.hint}</span>
                </button>
              ) : objectiveNode && objective ? (
                <p className="mx-objective">
                  next node <b style={{ color: objectiveNode.color }}>{objectiveNode.index} / {objectiveNode.label}</b>
                  <span>
                    {Math.round(objective.distance)} m {objective.arrow}
                  </span>
                </p>
              ) : allVisited ? (
                <p className="mx-objective">
                  all nodes decoded
                  <span>
                    {shardCount}/{SHARD_POSITIONS.length} shards
                  </span>
                </p>
              ) : null}
            </div>
          )}

          {panelNode && panel && (
            <aside key={panel} className="mx-panel" style={cssVar(panelNode.color)} role="dialog" aria-label={`${panelNode.label} — ${PANEL_TITLES[panel]}`}>
              <header className="flex items-start justify-between gap-4 border-b border-edge px-5 py-4 sm:px-7">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-[0.2em]" style={{ color: panelNode.color }}>
                    <span className="mr-2 inline-block h-1.5 w-1.5 animate-pulse rounded-full align-middle" style={{ background: panelNode.color }} />
                    {panelNode.index} / {panelNode.label} · {panelNode.landmark}
                  </p>
                  <h2 className="mt-1.5 text-xl font-bold tracking-tight text-white sm:text-2xl">{PANEL_TITLES[panel]}</h2>
                </div>
                <button ref={closeRef} type="button" className="mx-ghost shrink-0" onClick={closePanel} aria-label="Close panel">
                  <span className="mx-desktop">esc </span>✕
                </button>
              </header>
              <div className="mx-panel-body">
                <PanelContent id={panel} />
              </div>
              <footer className="flex items-center justify-between gap-2 border-t border-edge px-4 py-3 font-mono text-xs sm:px-7">
                {prevNode && (
                  <button type="button" className="mx-nav" style={cssVar(prevNode.color)} onClick={() => warp(prevNode.id)}>
                    ← {prevNode.index} <span className="hidden sm:inline">{prevNode.label}</span>
                  </button>
                )}
                <button type="button" className="mx-nav" onClick={closePanel}>
                  back to the map
                </button>
                {nextNode && (
                  <button type="button" className="mx-nav" style={cssVar(nextNode.color)} onClick={() => warp(nextNode.id)}>
                    <span className="hidden sm:inline">{nextNode.label}</span> {nextNode.index} →
                  </button>
                )}
              </footer>
            </aside>
          )}

          {finale && (
            <div className="mx-center mx-finale">
              <div className="mx-card max-w-lg text-center">
                <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-accent">
                  {NODES.length}/{NODES.length} nodes
                </p>
                <h2 className="mx-title mt-2">SYSTEM DECODED</h2>
                <p className="mt-3 text-[15px] leading-relaxed text-fog">
                  That was the whole CV. If it matches what you&apos;re building, the next move is a short message.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <a href={`mailto:${site.email}`} className="mx-primary">
                    Email Furkan
                  </a>
                  <a href="/cv.pdf" download="furkan_akar_cv.pdf" className="mx-ghost">
                    Download CV ↓
                  </a>
                  <button type="button" className="mx-ghost" onClick={() => setFinale(false)}>
                    Keep exploring
                  </button>
                </div>
                <p className="mt-5 font-mono text-[11px] text-mist">
                  {shardCount}/{SHARD_POSITIONS.length} data shards recovered
                  {shardCount < SHARD_POSITIONS.length ? ' — the rest are still out there' : ' — root access granted'}
                </p>
              </div>
            </div>
          )}
        </>
      )}

      {down && (
        <div className="mx-down" role="status">
          <p>connection lost</p>
          <span>traced by an agent — rerouting through the root node</span>
        </div>
      )}
      {combat.traced && phase === 'play' && !panel && <div className="mx-alert-frame" aria-hidden />}
      {combat.slow && phase === 'play' && <p className="mx-slow-tag">focus</p>}
      {warping && <div className="mx-warp" aria-hidden />}
    </div>
  );
};

export default MatrixGame;
