import type { createGlass } from "./glass";

export const wrap = (n: number, size: number) => ((n % size) + size) % size;

// Work in continuous slide coordinates so an interrupted animation never jumps.
export function relative(slot: number, position: number, size: number) {
  const d = wrap(slot - position, size);
  return d > size / 2 ? d - size : d;
}

// x(t) for cubic-bezier(.22, 1, .36, 1). Invert it once for the frame.
function ease(x: number) {
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 12; i++) {
    const t = (lo + hi) / 2;
    if (t * (0.66 + t * (-0.24 + 0.58 * t)) < x) lo = t;
    else hi = t;
  }
  return 1 - (1 - (lo + hi) / 2) ** 3;
}

type Drag = {
  id: number;
  startY: number;
  start: number;
  lastY: number;
  lastTime: number;
  speed: number;
  cell: number;
};

export function mountGallery(
  box: HTMLDivElement,
  count: number,
  active: number,
  notify: (index: number) => void,
  inspect: () => void,
) {
  const cards = Array.from(box.querySelectorAll<HTMLElement>("[data-cell]"));
  const images = cards
    .slice(0, count)
    .map((card) => card.querySelector("img")!);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let painter: ReturnType<typeof createGlass> | undefined;
  let loading = false,
    disposed = false,
    inView = true;
  let step = 1,
    width = 0,
    height = 0;
  let position = active,
    target = active,
    previous = active,
    power = 0;
  let tick = 0,
    lastTime = 0;
  let tween: { start: number; time: number; duration: number } | null = null;
  let drag: Drag | null = null;
  const offsets = cards.map(() => 0);

  function wake() {
    if (!disposed && !tick && !document.hidden && inView) {
      tick = requestAnimationFrame(frame);
    }
  }

  function measure() {
    width = box.clientWidth;
    height = box.clientHeight;
    const card = cards[0];
    step = Math.max(
      1,
      card.offsetHeight + Math.min(32, Math.max(24, height * 0.04)),
    );
    if (width && height && card.offsetWidth && card.offsetHeight) {
      painter?.resize(width, height, card.offsetWidth, card.offsetHeight);
      wake();
    }
  }

  function frame(now: number) {
    tick = 0;
    if (disposed || document.hidden || !inView || !width || !height) return;
    if (tween) {
      const t = Math.max(0, (now - tween.time) / tween.duration);
      if (t >= 1) {
        position = target;
        tween = null;
      } else {
        position = tween.start + (target - tween.start) * ease(t);
      }
    }
    const dt = Math.min(40, Math.max(1, now - lastTime));
    lastTime = now;
    const speed = Math.min(1, (Math.abs(position - previous) * 240) / dt);
    previous = position;
    power += (speed - power) * (1 - Math.exp(-dt / (speed > power ? 33 : 78)));
    if (reduced.matches || power < 0.004) power = 0;
    box.toggleAttribute("data-moving", power > 0.04);
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const d = relative(i, position, cards.length);
      const y = (offsets[i] = d * step);
      card.style.transform = `translate3d(-50%, calc(-50% + ${y}px), 0)`;
      if (!painter) {
        card.style.setProperty("--neighbor", String(Math.min(1, Math.abs(d))));
        card.style.setProperty("--power", String(power));
      }
    }
    if (painter) {
      painter.draw(offsets, power);
      if (painter) box.setAttribute("data-gl", "");
    }
    if (tween || power > 0) wake();
  }

  function snap(next: number, emit: boolean) {
    const changed = wrap(target, count) !== wrap(next, count);
    target = next;
    const distance = Math.abs(target - position);
    if (reduced.matches || distance < 0.001) {
      tween = null;
      position = target;
    } else {
      tween = {
        start: position,
        time: performance.now(),
        duration: 450 + Math.min(3, distance) * 120,
      };
    }
    wake();
    if (emit && changed) notify(wrap(target, count));
  }

  function release() {
    const pointer = drag?.id;
    drag = null;
    box.removeAttribute("data-dragging");
    if (pointer !== undefined && box.hasPointerCapture(pointer))
      box.releasePointerCapture(pointer);
  }

  function down(event: PointerEvent) {
    if (drag || !event.isPrimary || event.button !== 0) return;
    const cell = cards.indexOf(event.target as HTMLElement);
    if (cell === -1) return;
    box.setPointerCapture(event.pointerId);
    box.setAttribute("data-dragging", "");
    tween = null;
    drag = {
      id: event.pointerId,
      start: position,
      startY: event.clientY,
      lastY: event.clientY,
      lastTime: event.timeStamp,
      speed: 0,
      cell,
    };
  }

  function move(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId || count < 2) return;
    const dt = Math.max(1, event.timeStamp - drag.lastTime);
    const velocity = (drag.lastY - event.clientY) / step / dt;
    drag.speed += (velocity - drag.speed) * (1 - Math.exp(-dt / 30));
    drag.lastTime = event.timeStamp;
    drag.lastY = event.clientY;
    if (!reduced.matches) {
      position = drag.start + (drag.startY - event.clientY) / step;
      wake();
    }
  }

  function end(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return;
    const { cell, startY, start, speed, lastTime } = drag;
    release();
    if (event.type !== "pointerup") {
      snap(target, false);
      return;
    }
    const travel = (startY - event.clientY) / step;
    if (Math.abs(travel) * step < 5) {
      if (wrap(cell, count) === wrap(target, count)) {
        snap(target, false);
        inspect();
        return;
      }
      snap(Math.round(start + relative(cell, start, cards.length)), true);
      return;
    }
    if (count < 2) return;
    const momentum =
      event.timeStamp - lastTime < 90
        ? Math.max(-0.7, Math.min(0.7, speed * 110))
        : 0;
    const projection = travel + momentum;
    const next =
      Math.abs(projection) > 0.17 && Math.abs(projection) < 0.5
        ? Math.round(start) + Math.sign(projection)
        : Math.round(start + projection);
    snap(next, true);
  }

  function keys(event: KeyboardEvent) {
    if (event.key === "Enter") {
      event.preventDefault();
      inspect();
      return;
    }
    if (count < 2 || event.altKey || event.metaKey || event.ctrlKey) return;
    const direction =
      event.key === "ArrowDown" || event.key === "PageDown"
        ? 1
        : event.key === "ArrowUp" || event.key === "PageUp"
          ? -1
          : 0;
    if (!direction) return;
    event.preventDefault();
    release();
    snap(target + direction, true);
  }

  function fallback() {
    painter?.dispose();
    painter = undefined;
    box.removeAttribute("data-gl");
    wake();
  }

  async function enhance() {
    if (
      disposed ||
      loading ||
      painter ||
      reduced.matches ||
      !inView ||
      document.hidden ||
      !window.WebGL2RenderingContext
    )
      return;
    loading = true;
    try {
      const [{ createGlass }] = await Promise.all([
        import("./glass"),
        Promise.all(images.map((image) => image.decode())),
      ]);
      if (disposed || reduced.matches) return;
      painter = createGlass(box, images, cards.length, fallback);
      measure();
    } catch {
      // The DOM already contains every image. Keep the same gestures and keyboard controls.
      fallback();
    } finally {
      loading = false;
    }
  }

  function motionPreference() {
    if (reduced.matches) {
      release();
      tween = null;
      position = previous = target;
      power = 0;
      fallback();
    } else {
      void enhance();
    }
  }

  function visibility() {
    if (document.hidden || !inView) {
      cancelAnimationFrame(tick);
      tick = 0;
    } else {
      wake();
      void enhance();
    }
  }

  const resize = new ResizeObserver(measure);
  const observer = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    visibility();
  });
  box.addEventListener("pointerdown", down);
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", end);
  box.addEventListener("lostpointercapture", end);
  box.addEventListener("keydown", keys);
  document.addEventListener("visibilitychange", visibility);
  reduced.addEventListener("change", motionPreference);
  observer.observe(box);
  resize.observe(box);
  measure();
  void enhance();
  return {
    select(index: number) {
      if (wrap(target, count) === index) return;
      release();
      snap(Math.round(position + relative(index, position, count)), false);
    },
    dispose() {
      disposed = true;
      release();
      cancelAnimationFrame(tick);
      observer.disconnect();
      resize.disconnect();
      reduced.removeEventListener("change", motionPreference);
      document.removeEventListener("visibilitychange", visibility);
      box.removeEventListener("keydown", keys);
      box.removeEventListener("pointerdown", down);
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerup", end);
      box.removeEventListener("pointercancel", end);
      box.removeEventListener("lostpointercapture", end);
      fallback();
    },
  };
}
