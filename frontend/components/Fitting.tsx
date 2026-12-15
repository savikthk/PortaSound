"use client";
import dynamic from "next/dynamic";
import { useState, useRef, useEffect } from "react";
import {
  BadgeCheck,
  Info,
  ShoppingBag,
  Columns2,
  X,
  Check,
} from "lucide-react";
import {
  title,
  initial,
  jack,
  money,
  art,
  type Product,
  type Variant,
} from "./catalog";
import { resolve, swapHead, best, type Selection } from "./sets";
import "./fitting.css";
const Viewer = dynamic(() => import("./Viewer"), {
  ssr: false,
  loading: () => <span className="loader">Собираем 3D-модель…</span>,
});

type Props = {
  products: Product[];
  verified: Record<string, string[]>;
  start: Selection;
  add: (v: Variant[]) => void;
};
function Sample({
  p,
  selected,
  change,
}: {
  p: Product;
  selected: boolean;
  change: () => void;
}) {
  return (
    <button
      className="sample"
      onClick={change}
      aria-label={title(p)}
      aria-pressed={selected}
      title={title(p)}
    >
      <span>
        <img src={art(p, true)} alt="" />
        {selected && <Check size={14} />}
      </span>
      {p.model}
    </button>
  );
}
export default function Fitting({ products, verified, start, add }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [sets, setSets] = useState([start]);
  const [active, focusSet] = useState(0);
  const comparing = sets.length === 2;
  const views = sets.map((s) => resolve(products, s));
  const { heads, head, hp, cables, cp, wire, price } = views[active];
  const ok = wire && verified[hp.slug]?.includes(wire.sku);
  const available = head.in_stock && (!wire || wire.in_stock);
  useEffect(() => {
    setSets([start]);
    focusSet(0);
  }, [start]);
  useEffect(() => {
    if (!viewport.current) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setReady(true);
          io.disconnect();
        }
      },
      { rootMargin: "460px" },
    );
    io.observe(viewport.current);
    return () => io.disconnect();
  }, []);
  const pick = (choice: Selection) =>
    setSets(sets.map((prev, i) => (active === i ? choice : prev)));
  function toggle() {
    if (comparing) {
      setSets([sets[active]]);
      focusSet(0);
      return;
    }
    const alt = cables.find(
      (c) => c.slug !== cp?.slug && c.variants.some((v) => v.in_stock),
    );
    setSets([
      sets[0],
      { head: head.sku, wire: alt ? best(alt, wire?.plug).sku : "" },
    ]);
    focusSet(1);
  }
  return (
    <section id="fitting" aria-labelledby="fit-title" className="fitting">
      <div className="title-row">
        <h2 id="fit-title">3D-примерка</h2>
        <button
          className="compare-button"
          aria-pressed={comparing}
          onClick={toggle}
        >
          {comparing ? (
            <>
              <X />
              Оставить {active === 0 ? "A" : "B"}
            </>
          ) : (
            <>
              <Columns2 />
              Сравнить<span> комплекты</span>
            </>
          )}
        </button>
      </div>
      <div className="fit-grid">
        <div className="visual" ref={viewport}>
          {ready && (
            <Viewer
              views={views.map((v) => v.view)}
              labels={views.map(
                (v) =>
                  v.hp.model +
                  (v.wire
                    ? " + " + v.cp?.model + " · " + jack(v.wire.plug)
                    : " · без кабеля"),
              )}
            />
          )}
        </div>
        <div className="config">
          {comparing ? (
            <div
              className="pairs"
              role="group"
              aria-label="Какой комплект менять"
            >
              {views.map((v, i) => (
                <button
                  key={i}
                  onClick={() => focusSet(i)}
                  aria-pressed={active === i}
                >
                  <b>{i === 0 ? "A" : "B"}</b>
                  <span>
                    {v.hp.model}
                    {v.cp ? " + " + v.cp.model : ""}
                    <small>{money(v.price)}</small>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <h3>Соберите комплект</h3>
          )}
          <div className="selector">
            <div>
              <h4>Наушники</h4>
              <span>{title(hp)}</span>
            </div>
            <div className="samples">
              {heads.map((p) => (
                <Sample
                  key={p.slug}
                  p={p}
                  selected={p.slug === hp.slug}
                  change={() =>
                    pick(swapHead(products, sets[active], initial(p)))
                  }
                />
              ))}
            </div>
            {hp.variants.length > 1 && (
              <div className="chips">
                {hp.variants.map((v) => (
                  <button
                    key={v.sku}
                    aria-pressed={head.sku === v.sku}
                    onClick={() => pick(swapHead(products, sets[active], v))}
                  >
                    {v.label}
                    {!v.in_stock && " · нет в наличии"}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="selector">
            <div>
              <h4>Кабель</h4>
              <span>{cp ? title(cp) : "Без кабеля"}</span>
            </div>
            <div className="samples">
              {cables.map((p) => (
                <Sample
                  key={p.slug}
                  p={p}
                  selected={cp?.slug === p.slug}
                  change={() =>
                    pick({
                      head: head.sku,
                      wire: best(p, wire?.plug || head.plug).sku,
                    })
                  }
                />
              ))}
              <button
                className="sample empty"
                aria-pressed={!wire}
                aria-label="Без кабеля"
                onClick={() => pick({ head: head.sku, wire: "" })}
              >
                <span />
                <span>Без</span>
              </button>
            </div>
          </div>
          <div className="junctions">
            <div>
              <span>К наушникам</span>
              <strong>{jack(head.connector)}</strong>
            </div>
            <div>
              <span>К источнику</span>
              {cp ? (
                <div className="chips">
                  {cp.variants.map((v) => (
                    <button
                      key={v.sku}
                      aria-pressed={v.sku === wire?.sku}
                      onClick={() => pick({ head: head.sku, wire: v.sku })}
                    >
                      {jack(v.plug)}
                    </button>
                  ))}
                </div>
              ) : (
                <strong>—</strong>
              )}
            </div>
          </div>
          <div aria-live="polite" className="fit-note">
            {wire ? (
              ok ? (
                <>
                  <BadgeCheck />
                  Сочетание проверено в демокаталоге
                </>
              ) : (
                <>
                  <Info />
                  Разъём совпадает. Посадка не проверена.
                </>
              )
            ) : (
              <>
                <Info />
                Выбраны только наушники
              </>
            )}
          </div>
          <button
            className="cta"
            disabled={!available}
            onClick={() => add(wire ? [head, wire] : [head])}
          >
            <ShoppingBag />
            {available
              ? wire
                ? "Комплект в корзину"
                : "В корзину"
              : "Нет в наличии"}{" "}
            <b>{money(price)}</b>
          </button>
          <small className="disclaimer">
            Демонстрационные модели. Оттенки и форма условные.
          </small>
        </div>
      </div>
    </section>
  );
}
