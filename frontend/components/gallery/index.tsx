"use client";

import { useEffect, useId, useRef, type CSSProperties } from "react";
import { mountGallery, relative, wrap } from "./motion";
import styles from "./gallery.module.css";

type Props = {
  slides: { src: string; alt: string }[];
  index: number;
  onChange: (i: number) => void;
  onInspect: () => void;
};

export default function Gallery({ slides, index, onChange, onInspect }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const controller = useRef<ReturnType<typeof mountGallery> | null>(null);
  const size = slides.length;
  const active = size ? wrap(index, size) : 0;
  const last = useRef({ active, onChange, onInspect });
  const filter = "prism-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const sources = JSON.stringify(slides.map((slide) => slide.src));
  // With two products both neighbours show the same image, on opposite sides.
  const cells = size === 2 ? [...slides, ...slides] : slides;

  useEffect(() => {
    last.current = { active, onChange, onInspect };
    controller.current?.select(active);
  }, [active, onChange, onInspect]);

  useEffect(() => {
    if (!box.current || !size) return;
    const instance = mountGallery(
      box.current,
      size,
      last.current.active,
      (i) => last.current.onChange(i),
      () => last.current.onInspect(),
    );
    controller.current = instance;
    return () => {
      controller.current = null;
      instance.dispose();
    };
  }, [size, sources]);

  if (!size) return null;
  return (
    <div
      className={styles.window}
      ref={box}
      role="region"
      aria-label="Фотографии товаров"
      aria-roledescription="Карусель"
      aria-keyshortcuts="ArrowUp ArrowDown PageUp PageDown Enter"
      tabIndex={0}
      data-interactive={size > 1 ? "" : undefined}
      style={{ "--prism": `url(#${filter})` } as CSSProperties}
    >
      <ol className={styles.strip}>
        {cells.map(({ src, alt }, i) => (
          <li
            key={i}
            data-cell=""
            aria-current={i === active || undefined}
            aria-hidden={i !== active}
            style={
              { "--slot": relative(i, active, cells.length) } as CSSProperties
            }
          >
            {/* The same decoded images supply the CSS fallback and WebGL textures. */}
            <img src={src} alt={alt} draggable={false} />
          </li>
        ))}
      </ol>
      <span className={styles.hidden} role="status" aria-atomic="true">
        {active + 1} из {size}. {slides[active].alt}
      </span>
      <svg className={styles.hidden} aria-hidden="true" width="0" height="0">
        <defs>
          <filter id={filter} colorInterpolationFilters="sRGB">
            <feOffset in="SourceGraphic" dx="-3" dy="-1" result="left" />
            <feOffset in="SourceGraphic" dx="3" dy="1" result="right" />
            <feColorMatrix
              in="left"
              values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
              result="red"
            />
            <feColorMatrix
              in="SourceGraphic"
              values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
              result="green"
            />
            <feColorMatrix
              in="right"
              values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
              result="blue"
            />
            <feBlend in="red" in2="green" mode="screen" result="rg" />
            <feBlend in="rg" in2="blue" mode="screen" />
          </filter>
        </defs>
      </svg>
    </div>
  );
}
