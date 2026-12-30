import type { ReactNode } from 'react';
import { MIN_WALL, type ReliefParams, type WeaveParams } from '../core/types';
import { sampleUrl } from '../samples';
import { useStudio } from '../store';
import { geometry } from '../worker/client';

function download(data: ArrayBuffer, name: string) {
  const url = URL.createObjectURL(new Blob([data]));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function Slider(props: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange(v: number): void }) {
  const { label, value, unit = '', onChange, ...range } = props;
  return (
    <label className="row">
      <span>{label}</span>
      <input type="range" value={value} {...range} onChange={(e) => onChange(+e.target.value)} />
      <output>{value}{unit}</output>
    </label>
  );
}

function Choice(props: { label: string; value: string | number; options: [string | number, string][]; onChange(v: string): void }) {
  return (
    <label className="row">
      <span>{props.label}</span>
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section><h2>{title}</h2>{children}</section>
);

export function Panel() {
  const s = useStudio();
  const { model, weave, relief, look } = s;
  const selected = s.selection.flat().length;
  const area = model?.bodies.reduce((sum, b, i) => sum + s.selection[i].reduce((a, r) => a + b.regions[r].area, 0), 0) ?? 0;
  const stem = model?.name.replace(/\.\w+$/, '') ?? 'model';
  const walls = s.baked?.flatMap((b) => (b?.wall != null ? [b.wall] : [])) ?? [];
  const wall = walls.length ? Math.min(...walls) : null;
  const fail = (e: unknown) => useStudio.setState({ error: e instanceof Error ? e.message : String(e) });

  const saveStl = async () => {
    const meshes = s.baked?.flatMap((b) => (b ? [b.mesh] : [])) ?? [];
    download(await geometry.writeStl(meshes), `${stem}-carbon.stl`);
  };

  return (
    <aside>
      <h1>FrameStudio</h1>

      <Section title="模型">
        <div className="buttons">
          <button onClick={() => s.loadUrl(sampleUrl('bottom.obj'), 'bottom.obj').catch(fail)}>示例：底框</button>
          <button onClick={() => s.loadUrl(sampleUrl('top.obj'), 'top.obj').catch(fail)}>示例：上盖</button>
        </div>
        <input
          type="file"
          accept=".obj,.stl"
          aria-label="打开模型文件"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) await s.load(file.name, await file.arrayBuffer());
          }}
        />
        {model && <p>{model.name}{model.unitScale !== 1 && '（按米读取，已换算为毫米）'}</p>}
        {model?.bodies.map((b, i) => (
          <label key={i} className="check">
            <input type="checkbox" checked={!s.hidden[i]} onChange={() => s.toggleBody(i)} />
            {b.name} · {(b.indices.length / 3).toLocaleString()} 面
          </label>
        ))}
      </Section>

      <Section title="贴图区域">
        <p>点击模型表面可以增减区域。已选 {selected} 个，共 {area.toFixed(0)} mm²。</p>
        <div className="buttons">
          <button onClick={s.selectOuterSides} disabled={!model}>自动选外侧面</button>
          <button onClick={s.clearSelection} disabled={!selected}>清空</button>
        </div>
      </Section>

      <Section title="花纹（实体外形）">
        <Choice label="编织" value={weave.float} options={[[2, '2×2 斜纹'], [1, '平纹']]} onChange={(v) => s.setWeave({ float: +v as WeaveParams['float'] })} />
        <Choice label="角度" value={weave.angle} options={[[45, '45°'], [0, '0°']]} onChange={(v) => s.setWeave({ angle: +v as WeaveParams['angle'] })} />
        <Slider label="纤维束宽" value={weave.towWidth} min={0.5} max={5} step={0.1} unit=" mm" onChange={(towWidth) => s.setWeave({ towWidth })} />
        <Choice label="方向" value={relief.direction} options={[['in', '向内刻（外形尺寸不变）'], ['out', '向外凸']]} onChange={(v) => s.setRelief({ direction: v as ReliefParams['direction'] })} />
        <Slider label="深度" value={relief.depth} min={0.05} max={0.6} step={0.05} unit=" mm" onChange={(depth) => s.setRelief({ depth })} />
        <Slider label="边缘过渡" value={relief.fade} min={0} max={2} step={0.1} unit=" mm" onChange={(fade) => s.setRelief({ fade })} />
        <Slider label="网格精度" value={relief.edge} min={0.15} max={1} step={0.05} unit=" mm" onChange={(edge) => s.setRelief({ edge })} />
      </Section>

      <Section title="碳纤维效果（仅预览）">
        <button onClick={() => s.setView(s.view === 'carbon' ? 'shape' : 'carbon')} disabled={!selected}>
          {s.view === 'carbon' ? '返回实体外形' : '渲染碳纤维效果'}
        </button>
        {s.view === 'carbon' && (
          <>
            <Slider label="清漆光泽" value={look.gloss} min={0} max={1} step={0.05} onChange={(gloss) => s.setLook({ gloss })} />
            <label className="row"><span>染色</span><input type="color" value={look.tint} onChange={(e) => s.setLook({ tint: e.target.value })} /></label>
          </>
        )}
      </Section>

      <Section title="导出">
        <button onClick={() => saveStl().catch(fail)} disabled={!s.ready}>导出 STL</button>
        {s.ready && <p>{s.baked!.reduce((n, b) => n + (b ? b.mesh.indices.length / 3 : 0), 0).toLocaleString()} 个三角面</p>}
        {s.ready && wall !== null && (wall < MIN_WALL
          ? <p role="alert">最薄处只剩 {Math.max(0, wall).toFixed(2)} mm，低于 {MIN_WALL} mm，请减小深度或改为向外凸。</p>
          : <p>最薄处剩余 {wall.toFixed(2)} mm，可以打印。</p>)}
      </Section>

      <p role="status">{s.busy}</p>
      {s.error && <p role="alert">{s.error}</p>}
    </aside>
  );
}
