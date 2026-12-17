"use client";
import { useEffect, useRef, useState } from "react";
import { storeName } from "../brand";
import {
  ArrowUp,
  ArrowUpRight,
  Box,
  Search,
  ShoppingBag,
  X,
  Check,
} from "lucide-react";
import ProductGrid from "./ProductGrid";
import Cart from "./Cart";
import Hero, { Specs } from "./Hero";
import Theme from "./Theme";
import { readSetting, writeSetting } from "./storage";
import Fitting from "./Fitting";
import { choose, type Selection } from "./sets";
import {
  art,
  title,
  money,
  initial,
  supported,
  type Product,
  type Variant,
  type Line,
} from "./catalog";

type Panel =
  | { type: "product"; product: Product; variant: Variant }
  | { type: "cart" }
  | null;
type Props = { products: Product[]; verified: Record<string, string[]> };
function Logo() {
  return (
    <a
      href="#top"
      className="logo"
      aria-label={`${storeName}, начало страницы`}
    >
      <img src="/icon.svg" width="38" height="38" alt="" />
      {storeName}
    </a>
  );
}
export default function Store({ products, verified }: Props) {
  const [filter, filterBy] = useState(""),
    [query, search] = useState("");
  const [panel, open] = useState<Panel>(null);
  const [items, save] = useState<Line[]>([]),
    [loaded, load] = useState(false);
  const [start, select] = useState<Selection>(() => choose(products));
  const dialog = useRef<HTMLDialogElement>(null);
  const [checkout, setCheckout] = useState(false);
  const close = () => {
    setCheckout(false);
    open(null);
  };
  useEffect(() => {
    if (panel?.type === "cart" && dialog.current) {
      dialog.current.scrollTop = 0;
      dialog.current
        .querySelector<HTMLElement>("#dialog-name")
        ?.focus({ preventScroll: true });
    }
  }, [checkout]);
  useEffect(() => {
    try {
      const saved = JSON.parse(readSetting("cart") || "[]");
      if (Array.isArray(saved))
        save(
          saved.filter(
            (l) =>
              l &&
              products.some((p) => p.variants.some((v) => v.sku === l.sku)) &&
              Number.isInteger(l.quantity) &&
              l.quantity > 0 &&
              l.quantity <= 20 &&
              Number.isSafeInteger(l.expected_unit_price_kopecks),
          ),
        );
    } catch {}
    load(true);
  }, [products]);
  useEffect(() => {
    if (loaded) writeSetting("cart", JSON.stringify(items));
  }, [items, loaded]);
  const panelType = panel?.type;
  useEffect(() => {
    const el = dialog.current!;
    if (!panelType) {
      el.close();
      return;
    }
    if (!el.open) el.showModal();
    el.scrollTop = 0;
    el.querySelector("button")?.focus({ preventScroll: true });
  }, [panelType]);
  function add(variants: Variant[]) {
    const next = items.slice();
    for (const x of variants) {
      const n = next.findIndex((l) => l.sku === x.sku);
      const line = {
        sku: x.sku,
        quantity: Math.min(20, (next[n]?.quantity || 0) + 1),
        expected_unit_price_kopecks: x.price_kopecks,
      };
      if (n === -1) next.push(line);
      else next[n] = line;
    }
    save(next);
    open({ type: "cart" });
  }
  function show(product: Product, variant = initial(product)) {
    open({ type: "product", product, variant });
  }
  function fit(p: Product, x: Variant) {
    select(choose(products, p, x));
    close();
    requestAnimationFrame(() =>
      document.getElementById("fitting")?.scrollIntoView(),
    );
  }
  const hasStudio = products.some((p) => supported(p) && p.category === "iem");
  const count = items.reduce((a, b) => a + b.quantity, 0);
  const detail = panel?.type === "product" ? panel : null;
  return (
    <div className="shop" id="top">
      <header>
        <Logo />
        <nav>
          <a href="#catalog">Каталог</a>
          {hasStudio && (
            <a href="#fitting" aria-label="3D-примерка">
              <Box size={17} aria-hidden="true" />
              3D<span>-примерка</span>
            </a>
          )}
          <a href="#about">О магазине</a>
        </nav>
        <div className="tools">
          <Theme />
          <button
            aria-label="Поиск"
            onClick={() => {
              filterBy("");
              document.getElementById("search")?.focus({ preventScroll: true });
              document.getElementById("catalog")?.scrollIntoView();
            }}
          >
            <Search />
          </button>
          <button onClick={() => open({ type: "cart" })} aria-label="Корзина">
            <ShoppingBag />
            <span>Корзина</span>
            <b>{count}</b>
          </button>
        </div>
      </header>
      <main>
        <Hero {...{ products, show, add, fit }} />
        <ProductGrid
          {...{
            products,
            filter,
            filterBy,
            query,
            search,
            show,
            fit,
            hasStudio,
          }}
        />
        {hasStudio && <Fitting {...{ products, verified, start, add }} />}
      </main>
      <footer id="about">
        <Logo />
        <div>
          <h3>О магазине</h3>
          <p>
            Проводные наушники, сменные кабели и аксессуары. В 3D-примерке можно
            посмотреть, как они сочетаются, и выбрать разъём под свой плеер.
          </p>
          <small>
            Демомагазин. Товары вымышлены, заявки сохраняются локально без
            оплаты.
          </small>
        </div>
        <a href="#top">
          Наверх <ArrowUp size={18} />
        </a>
      </footer>
      <dialog
        ref={dialog}
        onCancel={close}
        aria-labelledby="dialog-name"
        onClick={(e) => {
          if (
            e.target === dialog.current &&
            e.clientX < dialog.current!.getBoundingClientRect().left
          )
            close();
        }}
      >
        <div className="title-row">
          <h3 id="dialog-name" tabIndex={-1}>
            {detail
              ? title(detail.product)
              : checkout
                ? "Оформление"
                : "Корзина"}
          </h3>
          <button aria-label="Закрыть" onClick={close}>
            <X />
          </button>
        </div>
        {panelType === "cart" && (
          <Cart
            {...{ products, items, close, checkout, setCheckout }}
            clear={() => save([])}
            change={(s, d) =>
              save(
                items
                  .map((l) =>
                    l.sku === s
                      ? { ...l, quantity: Math.min(20, l.quantity + d) }
                      : l,
                  )
                  .filter((l) => l.quantity > 0),
              )
            }
          />
        )}
        {detail && (
          <div className="detail">
            <img src={art(detail.product)} alt={title(detail.product)} />
            <p>{detail.product.description}</p>
            <div className="chips">
              {detail.product.variants.map((x) => (
                <button
                  key={x.sku}
                  aria-pressed={detail.variant === x}
                  onClick={() => open({ ...detail, variant: x })}
                >
                  {detail.variant === x && <Check size={14} />}
                  {x.label}
                </button>
              ))}
            </div>
            <Specs product={detail.product} variant={detail.variant} />
            <button
              className="cta"
              disabled={!detail.variant.in_stock}
              onClick={() => add([detail.variant])}
            >
              {detail.variant.in_stock ? "Добавить в корзину" : "Нет в наличии"}{" "}
              <b>{money(detail.variant.price_kopecks)}</b>
            </button>
            {hasStudio && supported(detail.product) && (
              <button
                className="try"
                onClick={() => fit(detail.product, detail.variant)}
              >
                <Box />
                Примерить в 3D
                <ArrowUpRight />
              </button>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
}
