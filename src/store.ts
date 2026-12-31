import { create } from 'zustand';
import { outerSideRegions, topRegions } from './core/segment';
import type { BakedBody, Model, ReliefParams, WeaveParams } from './core/types';
import { geometry } from './worker/client';

export interface Look {
  /** Multiplies the weave colour. */
  tint: string;
  /** Strength of the clear lacquer, 0..1. */
  gloss: number;
}

export type Preset = 'sides+top' | 'sides' | 'top';

interface State {
  model: Model | null;
  /** Chosen region ids, per body. */
  selection: number[][];
  hidden: boolean[];
  weave: WeaveParams;
  look: Look;
  relief: ReliefParams;
  /** Relief per body (null = body has no texture). The previous one stays visible while a new one is computed. */
  baked: (BakedBody | null)[] | null;
  /** True when `baked` matches the current settings, i.e. it can be exported. */
  ready: boolean;
  /** 'shape' = plain grey geometry for tuning, 'carbon' = the finished look. */
  view: 'shape' | 'carbon';
  busy: string | null;
  error: string | null;

  load(fileName: string, data: ArrayBuffer): Promise<void>;
  loadUrl(url: string, name: string): Promise<void>;
  toggleRegion(body: number, region: number): void;
  selectPreset(preset: Preset): void;
  clearSelection(): void;
  toggleBody(body: number): void;
  setWeave(patch: Partial<WeaveParams>): void;
  setLook(patch: Partial<Look>): void;
  setRelief(patch: Partial<ReliefParams>): void;
  setView(view: State['view']): void;
}

/** The glass panels are thin plates; only the thickest body gets a texture by default. */
function presetSelection(model: Model, preset: Preset) {
  const height = model.bodies.map(({ positions }) => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 2; i < positions.length; i += 3) {
      min = Math.min(min, positions[i]);
      max = Math.max(max, positions[i]);
    }
    return max - min;
  });
  const frame = height.indexOf(Math.max(...height));
  return model.bodies.map((body, i) =>
    i === frame
      ? [...(preset !== 'top' ? outerSideRegions(body) : []), ...(preset !== 'sides' ? topRegions(body) : [])]
      : [],
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useStudio = create<State>((set, get) => {
  let revision = 0;

  /** Apply a change that affects the geometry, show the shape and recompute the relief in the background. */
  const change = (patch: Partial<State>) => {
    set({ ...patch, view: 'shape', ready: false, error: null });
    void rebuild(++revision);
  };

  const rebuild = async (mine: number) => {
    const { model, selection, weave, relief } = get();
    if (!model) return;
    const current = () => mine === revision;
    try {
      await sleep(150); // let a slider drag settle
      if (!current()) return;
      set({ busy: '正在更新外形…' });
      const baked: (BakedBody | null)[] = [];
      for (const [i, body] of model.bodies.entries()) {
        baked.push(selection[i].length ? await geometry.bakeRelief(body, selection[i], weave, relief) : null);
        if (!current()) return;
      }
      set({ baked, ready: baked.some(Boolean) });
    } catch (e) {
      if (current()) set({ error: message(e) });
    } finally {
      if (current()) set({ busy: null });
    }
  };

  return {
    model: null,
    selection: [],
    hidden: [],
    weave: { float: 2, towWidth: 2.5, angle: 45, topShift: { along: 0, across: 0 } },
    look: { tint: '#ffffff', gloss: 1 },
    // Sized for a 0.4 mm nozzle; finer weaves get lost in the extrusion width.
    relief: { depth: 0.3, direction: 'in', edge: 0.3, fade: 0.4 },
    baked: null,
    ready: false,
    view: 'shape',
    busy: null,
    error: null,

    async load(fileName, data) {
      set({ busy: '正在解析模型…', error: null });
      try {
        const model = await geometry.importModel(fileName, data);
        change({ model, selection: presetSelection(model, 'sides+top'), hidden: model.bodies.map(() => false), baked: null });
      } catch (e) {
        set({ error: message(e), busy: null });
      }
    },
    async loadUrl(url, name) {
      const response = await fetch(url);
      if (!response.ok) return set({ error: `无法读取 ${name}` });
      await get().load(name, await response.arrayBuffer());
    },
    toggleRegion(body, region) {
      change({
        selection: get().selection.map((ids, i) =>
          i !== body ? ids : ids.includes(region) ? ids.filter((r) => r !== region) : [...ids, region],
        ),
      });
    },
    selectPreset(preset) {
      const { model } = get();
      if (model) change({ selection: presetSelection(model, preset) });
    },
    clearSelection: () => change({ selection: get().selection.map(() => []) }),
    toggleBody: (body) => set(({ hidden }) => ({ hidden: hidden.map((h, i) => (i === body ? !h : h)) })),
    setWeave: (patch) => change({ weave: { ...get().weave, ...patch } }),
    setLook: (patch) => set(({ look }) => ({ look: { ...look, ...patch } })),
    setRelief: (patch) => change({ relief: { ...get().relief, ...patch } }),
    setView: (view) => set({ view }),
  };
});
