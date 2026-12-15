"use client";
import { useEffect, useRef, useState } from "react";
import {
  Minus,
  Plus,
  RotateCcw,
  Move3d,
  Maximize2,
  Minimize2,
} from "lucide-react";
import * as T from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { createSet, setAttachment } from "./model";
import type { SetView } from "./sets";

function release(group: T.Group) {
  const materials = new Set<T.Material>();
  group.traverse((n) => {
    if (n instanceof T.Mesh) {
      n.geometry.dispose();
      for (const m of Array.isArray(n.material) ? n.material : [n.material])
        materials.add(m);
    }
  });
  materials.forEach((m) => m.dispose());
}

type Slot = { key: string; model: T.Group; view: SetView; started: number };
function mount(canvas: HTMLCanvasElement, failed: () => void) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.debug.onShaderError = failed;
  const scene = new T.Scene();
  const env = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(env, 0.04);
  scene.environment = texture.texture;
  env.dispose();
  pmrem.dispose();
  const key = new T.DirectionalLight(0xfff9f2, 1.9);
  key.position.set(-4, 7, 5);
  const rim = new T.DirectionalLight(0xdce9ff, 3.8);
  rim.position.set(6, 1, -2);
  const fill = new T.DirectionalLight(0xffffff, 1);
  fill.position.set(-2, -5, 2);
  scene.add(key, rim, fill);
  const camera = new T.PerspectiveCamera(26, 1, 0.1, 80);
  camera.position.set(0, 0, 13);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableZoom = false;
  controls.rotateSpeed = 0.82;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let slots: Slot[] = [],
    raf = 0,
    width = 0,
    height = 0;
  function render() {
    if (!raf) raf = requestAnimationFrame(draw);
  }
  // Both halves of a comparison use one camera and lighting rig, even on mobile.
  function draw(now: number) {
    raf = 0;
    if (!width || !height || !slots.length) return;
    const vertical = height > width * 1.1;
    const w = vertical ? width : width / slots.length;
    const h = vertical ? height / slots.length : height;
    camera.aspect = w / h;
    camera.fov = T.MathUtils.radToDeg(
      2 * Math.atan(Math.max(3.12, 3.48 / camera.aspect) / 13),
    );
    camera.updateProjectionMatrix();
    renderer.setScissorTest(true);
    for (const [i, slot] of slots.entries()) {
      if (slot.started) {
        const t = reduced.matches
          ? 1
          : Math.min(1, Math.max(0, now - slot.started) / 450);
        setAttachment(slot.model, 1 - (1 - t) ** 3);
        if (t < 1) render();
        else slot.started = 0;
      }
      const x = vertical ? 0 : i * w,
        y = vertical ? height - (i + 1) * h : 0;
      renderer.setViewport(x, y, w, h);
      renderer.setScissor(x, y, w, h);
      slot.model.visible = true;
      renderer.render(scene, camera);
      slot.model.visible = false;
    }
    renderer.setScissorTest(false);
  }
  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    render();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  controls.addEventListener("change", render);
  canvas.addEventListener("webglcontextlost", failed);
  function zoom(by: number) {
    camera.zoom = T.MathUtils.clamp(camera.zoom * by, 0.65, 3.2);
    camera.updateProjectionMatrix();
    render();
  }
  function reset() {
    controls.reset();
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    render();
  }
  function keydown(e: KeyboardEvent) {
    const angles: Record<string, [number, number]> = {
      ArrowUp: [0, -0.22],
      ArrowDown: [0, 0.22],
      ArrowLeft: [-0.22, 0],
      ArrowRight: [0.22, 0],
    };
    if (angles[e.key]) {
      const [a, b] = angles[e.key],
        pos = new T.Spherical().setFromVector3(camera.position);
      pos.theta += a;
      pos.phi += b;
      pos.makeSafe();
      camera.position.setFromSpherical(pos);
      controls.update();
    } else if (e.key === "+" || e.key === "=") zoom(1.2);
    else if (e.key === "-") zoom(1 / 1.2);
    else if (e.key === "Home") reset();
    else return;
    e.preventDefault();
  }
  canvas.addEventListener("keydown", keydown);
  function remove(slot: Slot) {
    scene.remove(slot.model);
    release(slot.model);
  }
  return {
    zoom,
    reset,
    update(views: SetView[]) {
      slots.slice(views.length).forEach(remove);
      slots = views.map((view, i) => {
        const key = JSON.stringify(view);
        const prev = slots[i];
        if (prev?.key === key) return prev;
        if (prev) remove(prev);
        const model = createSet(view);
        model.visible = false;
        scene.add(model);
        const animate =
          prev &&
          view.cable &&
          prev.view.cable !== view.cable &&
          !reduced.matches;
        return { key, model, view, started: animate ? performance.now() : 0 };
      });
      render();
    },
    dispose() {
      observer.disconnect();
      controls.dispose();
      canvas.removeEventListener("keydown", keydown);
      canvas.removeEventListener("webglcontextlost", failed);
      cancelAnimationFrame(raf);
      slots.forEach(remove);
      texture.dispose();
      renderer.dispose();
    },
  };
}

export default function Viewer({
  views,
  labels,
}: {
  views: SetView[];
  labels: string[];
}) {
  const dom = useRef<HTMLCanvasElement>(null);
  const engine = useRef<ReturnType<typeof mount> | null>(null);
  const frame = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (failed) return;
    try {
      engine.current = mount(dom.current!, () => setFailed(true));
    } catch {
      setFailed(true);
    }
    return () => {
      engine.current?.dispose();
      engine.current = null;
    };
  }, [failed]);
  useEffect(() => {
    engine.current?.update(views);
  }, [views]);
  function expand() {
    const stage = frame.current!;
    stage.close();
    if (full) stage.show();
    else stage.showModal();
    setFull(!full);
    stage
      .querySelector<HTMLButtonElement>(".expand")
      ?.focus({ preventScroll: true });
  }
  return (
    <dialog
      open
      className="stage"
      ref={frame}
      onCancel={(e) => {
        e.preventDefault();
        if (full) expand();
      }}
      aria-label="Примерка комплекта"
    >
      {failed ? (
        <div className="still-life">
          {views.map((v, i) => (
            <div key={i}>
              <img src={"/art/" + v.phones + ".webp"} alt="Наушники" />
              {v.cable && (
                <img src={"/art/" + v.cable + ".webp"} alt="Кабель" />
              )}
              <p>{labels[i]}</p>
            </div>
          ))}
          <p>Режим фото. Для вращения нужен WebGL 2.</p>
        </div>
      ) : (
        <>
          <canvas
            ref={dom}
            className="model"
            tabIndex={0}
            aria-label="3D-модель комплекта. Вращайте мышью или стрелками. Плюс и минус меняют масштаб. Home возвращает исходный вид."
          />
          <div className={"captions" + (views.length > 1 ? " split" : "")}>
            {labels.map((text, i) => (
              <div key={i}>
                {views.length > 1 && <b>{i === 0 ? "A" : "B"}</b>}
                {text}
              </div>
            ))}
          </div>
          <div className="view-tools">
            <button
              aria-label="Приблизить"
              onClick={() => engine.current?.zoom(1.22)}
            >
              <Plus />
            </button>
            <button
              aria-label="Отдалить"
              onClick={() => engine.current?.zoom(1 / 1.22)}
            >
              <Minus />
            </button>
            <button
              aria-label="Сбросить ракурс"
              onClick={() => engine.current?.reset()}
            >
              <RotateCcw />
            </button>
          </div>
          <span className="orbit-note">
            <Move3d size={19} /> Потяните, чтобы повернуть
          </span>
        </>
      )}
      <button
        className="expand"
        onClick={expand}
        aria-label={full ? "Свернуть" : "На весь экран"}
      >
        {full ? <Minimize2 /> : <Maximize2 />}
      </button>
    </dialog>
  );
}
