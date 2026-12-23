import { useEffect, useRef, useState } from "react";
import { readSetting, writeSetting } from "./storage";
import {
  Sun,
  Sunset,
  Moon,
  Clock3,
  CloudMoon,
  Check,
  Eclipse,
  Palette,
} from "lucide-react";

const modes = {
  auto: "По времени суток",
  day: "Матча",
  lacquer: "Тёмный лак",
  poster: "Афиша",
  gold: "Закат",
  dusk: "Сумерки",
  night: "Ночь",
};
const faces = {
  signature: "Comforter",
  pen: "Marck Script",
  editorial: "Cormorant",
  studio: "Unbounded",
};
type Face = keyof typeof faces;
type Mode = keyof typeof modes;
const icons = {
  auto: Clock3,
  day: Sun,
  lacquer: Eclipse,
  poster: Palette,
  gold: Sunset,
  dusk: CloudMoon,
  night: Moon,
};
function palette(hour: number) {
  return hour < 6 || hour >= 22
    ? "night"
    : hour < 8 || hour >= 19
      ? "dusk"
      : hour >= 17
        ? "gold"
        : "day";
}

export default function Theme() {
  const [mode, setMode] = useState<Mode>("day");
  const [face, setFace] = useState<Face>("signature");
  const [fonts, showFonts] = useState(false);
  const [now, setNow] = useState<Date>();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const saved = readSetting("palette");
    if (saved && Object.hasOwn(modes, saved)) setMode(saved as Mode);
    const type = readSetting("face");
    if (type && Object.hasOwn(faces, type)) setFace(type as Face);
    const update = () => setNow(new Date());
    update();
    const timer = setInterval(update, 15000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const real = mode === "auto" ? palette(now?.getHours() ?? 12) : mode;
  useEffect(() => {
    const shop = root.current?.closest<HTMLElement>(".shop");
    if (shop) {
      shop.dataset.tone = real;
      shop.dataset.face = face;
    }
  }, [real, face]);
  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const Symbol = icons[real];
  return (
    <div
      className="theme"
      ref={root}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setOpen(false);
          root.current?.querySelector("button")?.focus();
        }
      }}
    >
      <button
        onClick={() => setOpen(!open)}
        title="Оформление витрины"
        aria-label="Цветовая тема и шрифт"
        aria-expanded={open}
      >
        <Symbol />
        <time>
          {now?.toLocaleTimeString("ru-RU", {
            hour: "2-digit",
            minute: "2-digit",
          }) ?? "– –"}
        </time>
      </button>
      {open && (
        <div className="themes" role="group" aria-label="Оформление витрины">
          <div className="theme-sections">
            <button
              type="button"
              aria-pressed={!fonts}
              onClick={() => showFonts(false)}
            >
              Цвет
            </button>
            <button
              type="button"
              aria-pressed={fonts}
              onClick={() => showFonts(true)}
            >
              Шрифт
            </button>
          </div>
          {fonts
            ? (Object.keys(faces) as Face[]).map((name) => (
                <button
                  type="button"
                  key={name}
                  data-type={name}
                  aria-pressed={face === name}
                  onClick={() => {
                    setFace(name);
                    writeSetting("face", name);
                    setOpen(false);
                    root.current
                      ?.querySelector("button")
                      ?.focus({ preventScroll: true });
                  }}
                >
                  <span>{faces[name]}</span>
                  <em aria-hidden="true">
                    <span>Каталог</span>
                    <span>Nami Yuki</span>
                  </em>
                  {name === face && <Check />}
                </button>
              ))
            : (Object.keys(modes) as Mode[]).map((name) => {
                return (
                  <button
                    key={name}
                    data-palette={name}
                    onClick={() => {
                      setMode(name);
                      setOpen(false);
                      writeSetting("palette", name);
                    }}
                    aria-pressed={mode === name}
                  >
                    {name === "auto" ? <Clock3 /> : <i aria-hidden="true" />}
                    {modes[name]}
                    {name === mode && <Check />}
                  </button>
                );
              })}
        </div>
      )}
    </div>
  );
}
