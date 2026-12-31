import { Bounds, Environment, Lightformer, OrbitControls } from '@react-three/drei';
import { Canvas, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import type { MeshPhysicalMaterial } from 'three';
import type { BakedBody, Body } from '../core/types';
import { useStudio } from '../store';
import { smoothGeometry, texturedGeometry } from './bodyGeometry';
import { createCarbonMaterial, disposeCarbonMaterial, plainMaterial, plateMaterial } from './materials';

function BodyMesh({ body, index, carbon }: { body: Body; index: number; carbon: MeshPhysicalMaterial }) {
  const regions = useStudio((s) => s.selection[index]);
  const weave = useStudio((s) => s.weave);
  const view = useStudio((s) => s.view);
  const toggleRegion = useStudio((s) => s.toggleRegion);

  const base = useMemo(() => smoothGeometry(body), [body]);
  const { geometry, order } = useMemo(() => texturedGeometry(base, body, regions, weave), [base, body, regions, weave]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const materials = useMemo(() => {
    const plain = body.regions.length <= 3 ? plateMaterial : plainMaterial;
    return [view === 'carbon' ? carbon : plain, plain];
  }, [carbon, body, view]);
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4 || e.faceIndex == null) return; // a drag, not a click
    e.stopPropagation();
    toggleRegion(index, body.faceRegion[order[e.faceIndex]]);
  };
  return <mesh name={body.name} geometry={geometry} material={materials} onClick={onClick} />;
}

function ReliefMesh({ baked, index }: { baked: BakedBody; index: number }) {
  const toggleRegion = useStudio((s) => s.toggleRegion);
  const geometry = useMemo(() => smoothGeometry(baked.mesh, baked.normals), [baked]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4 || e.faceIndex == null) return;
    e.stopPropagation();
    toggleRegion(index, baked.faceRegion[e.faceIndex]);
  };
  return <mesh geometry={geometry} material={plainMaterial} onClick={onClick} />;
}

export function Viewer() {
  const { model, hidden, baked, view, look } = useStudio();
  const float = useStudio((s) => s.weave.float);

  const carbon = useMemo(() => createCarbonMaterial(float), [float]);
  useEffect(() => () => disposeCarbonMaterial(carbon), [carbon]);
  useEffect(() => {
    carbon.color.set(look.tint);
    carbon.clearcoat = look.gloss;
  }, [carbon, look]);

  return (
    <Canvas camera={{ position: [190, -210, 120], up: [0, 0, 1], fov: 30, near: 1, far: 5000 }} dpr={[1, 2]}>
      <color attach="background" args={['#1b1d21']} />
      {/* The shape view is lit from low down, so that grooves cast visible shading on the flat top too. */}
      {view === 'shape' ? (
        <>
          <directionalLight position={[220, -260, 110]} intensity={3} />
          <directionalLight position={[-250, 120, 90]} intensity={0.8} />
        </>
      ) : (
        <directionalLight position={[150, -200, 250]} intensity={1.5} />
      )}
      {/* Studio softboxes, built locally so nothing is fetched from a CDN. */}
      <Environment resolution={256} frames={1} environmentIntensity={view === 'shape' ? 0.3 : 1}>
        <color attach="background" args={['#30343b']} />
        <Lightformer intensity={5} position={[0, 0, 6]} scale={[8, 3, 1]} target={[0, 0, 0]} />
        <Lightformer intensity={4} position={[6, -4, 1]} scale={[2, 6, 1]} target={[0, 0, 0]} />
        <Lightformer intensity={3} position={[-6, -3, 2]} scale={[1, 6, 1]} target={[0, 0, 0]} />
        <Lightformer intensity={3} position={[0, 7, 2]} scale={[8, 1, 1]} target={[0, 0, 0]} />
      </Environment>
      {model && (
        <Bounds key={model.name} fit clip margin={1.15}>
          <group>
            {model.bodies.map((body, i) => {
              if (hidden[i]) return null;
              const relief = view === 'shape' ? baked?.[i] : null;
              return relief ? <ReliefMesh key={i} baked={relief} index={i} /> : <BodyMesh key={i} body={body} index={i} carbon={carbon} />;
            })}
          </group>
        </Bounds>
      )}
      <OrbitControls makeDefault zoomToCursor />
    </Canvas>
  );
}
