import { useState, useEffect, useRef } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Box,
  Plus,
  ChevronDown,
} from "lucide-react";
import Gallery from "./gallery";
import {
  art,
  category,
  title,
  initial,
  specs,
  money,
  supported,
  type Product,
  type Variant,
} from "./catalog";

export function Specs({
  product,
  variant,
  limit,
}: {
  product: Product;
  variant: Variant;
  limit?: number;
}) {
  return (
    <dl>
      {specs(product, variant)
        .slice(0, limit)
        .map(([k, val]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{val}</dd>
          </div>
        ))}
    </dl>
  );
}
type Props = {
  products: Product[];
  show: (p: Product) => void;
  fit: (p: Product, v: Variant) => void;
  add: (vs: Variant[]) => void;
};
export default function Hero({ products, show, fit, add }: Props) {
  const [index, select] = useState(0);
  const product = products[index] || products[0],
    v = initial(product);
  const count = products.length;
  const [summary, ...details] = product.description.split(/(?<=[.!?])\s+/);
  const n = (v: number) => String(v).padStart(2, "0");
  const hero = useRef<HTMLElement>(null);
  useEffect(() => {
    let cancel = false,
      cleanup: () => void = () => {};
    const motion = window.matchMedia("(prefers-reduced-motion:no-preference)");
    if (!motion.matches) return;
    void Promise.all([import("gsap"), import("gsap/ScrollTrigger")]).then(
      ([{ gsap }, { ScrollTrigger }]) => {
        if (cancel || !hero.current) return;
        gsap.registerPlugin(ScrollTrigger);
        const context = gsap.matchMedia();
        context.add(
          "(min-width: 900px) and (prefers-reduced-motion: no-preference)",
          () => {
            gsap.to(hero.current!.querySelectorAll(".intro,.info"), {
              y: 38,
              ease: "none",
              scrollTrigger: {
                trigger: hero.current,
                start: "top top",
                end: "bottom top",
                scrub: 0.6,
              },
            });
          },
        );
        cleanup = () => context.revert();
      },
    );
    return () => {
      cancel = true;
      cleanup();
    };
  }, []);
  return (
    <section className="hero" ref={hero} aria-label="Витрина">
      <div className="gallery-backdrop" aria-hidden="true" />
      <div className="gallery">
        <Gallery
          slides={products.map((p) => ({ src: art(p), alt: title(p) }))}
          index={index}
          onChange={select}
          onInspect={() => show(product)}
        />
      </div>
      <div className="intro" aria-live="polite">
        <div className="eyebrow">{category[product.category]}</div>
        <h1 key={product.slug}>
          <span>{product.brand}</span> <span>{product.model}</span>
        </h1>
        <div className="buy">
          <p className="price">
            {product.variants.length > 1 && <small>от </small>}
            {money(v.price_kopecks)}
          </p>
          <button
            className="cta"
            disabled={!v.in_stock}
            onClick={() =>
              product.variants.length > 1 ? show(product) : add([v])
            }
          >
            {v.in_stock ? "В корзину" : "Нет в наличии"}
            <Plus />
          </button>
        </div>
      </div>
      <div className="info">
        <div className="facts" key={product.slug}>
          <p>
            {summary}
            {details.length > 0 && <span> {details.join(" ")}</span>}
          </p>
          <Specs product={product} variant={v} limit={3} />
        </div>
        <div className="actions">
          {supported(product) && (
            <button className="try" onClick={() => fit(product, v)}>
              <Box />
              Примерить в 3D
            </button>
          )}
          <button className="more" onClick={() => show(product)}>
            Подробнее <ArrowUpRight />
          </button>
        </div>
      </div>
      <a href="#catalog" className="down">
        <ChevronDown size={18} />К каталогу
      </a>
      {count > 1 && (
        <div className="pager">
          <button
            className="arrow"
            aria-label="Предыдущий товар"
            onClick={() => select((index + count - 1) % count)}
          >
            <ArrowUp />
          </button>
          <button
            className="arrow"
            aria-label="Следующий товар"
            onClick={() => select((index + 1) % count)}
          >
            <ArrowDown />
          </button>
          <div className="scale">
            <b>{n(index + 1)}</b>
            <div className="ruler" role="group" aria-label="Перейти к товару">
              {products.map((p, j) => (
                <button
                  key={p.slug}
                  aria-pressed={j === index}
                  title={title(p)}
                  aria-label={title(p)}
                  onClick={() => select(j)}
                />
              ))}
            </div>
            <span>{n(count)}</span>
          </div>
        </div>
      )}
    </section>
  );
}
