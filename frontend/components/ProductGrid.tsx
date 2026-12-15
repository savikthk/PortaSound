import { Box, Search, X } from "lucide-react";
import {
  art,
  category,
  initial,
  jack,
  money,
  supported,
  title,
  type Product,
  type Variant,
} from "./catalog";

const categories: Record<string, string> = {
  iem: "Наушники",
  cable: "Кабели",
  dac: "ЦАПы",
  accessory: "Аксессуары",
  headphones: "Полноразмерные",
};

type Props = {
  products: Product[];
  filter: string;
  filterBy: (name: string) => void;
  query: string;
  search: (value: string) => void;
  show: (p: Product, variant: Variant) => void;
  fit: (p: Product, variant: Variant) => void;
  hasStudio: boolean;
};

function subtitle(p: Product) {
  const available = p.variants.filter((v) => v.in_stock);
  const variants = available.length ? available : p.variants;
  const connectors = [
    ...new Set(variants.map((v) => jack(v.connector)).filter(Boolean)),
  ].join(" / ");
  const a = p.specs;
  if (p.category === "iem") {
    const driver = a.configuration || (a.driver_mm && a.driver_mm + " мм");
    return [driver, connectors].filter(Boolean).join(" · ") || category.iem;
  }
  if (p.category === "cable") {
    const length = a.length_cm && Number(a.length_cm) / 100;
    return (
      [length && length.toLocaleString("ru-RU") + " м", connectors]
        .filter(Boolean)
        .join(" · ") || category.cable
    );
  }
  if (p.category === "dac" && a.output) {
    return [jack(initial(p).plug), jack(String(a.output))]
      .filter(Boolean)
      .join(" → ");
  }
  return category[p.category];
}

function price(p: Product) {
  const prices = p.variants
    .filter((v) => v.in_stock)
    .map((v) => v.price_kopecks);
  if (!prices.length) return "Нет в наличии";
  const minimum = Math.min(...prices);
  return (minimum < Math.max(...prices) ? "от " : "") + money(minimum);
}

function normalize(text: string) {
  return text
    .toLowerCase()
    .replaceAll(",", ".")
    .replaceAll("ё", "е")
    .replace(/[-\s]/g, "");
}

export default function ProductGrid({
  products,
  filter,
  filterBy,
  query,
  search,
  show,
  fit,
  hasStudio,
}: Props) {
  const terms = query.trim().split(/\s+/).map(normalize).filter(Boolean);
  const list = products.flatMap((product) => {
    if (filter && product.category !== filter) return [];
    if (!terms.length) return [{ product, match: product }];
    const shared = [
      title(product),
      category[product.category],
      categories[product.category],
    ];
    // Both ends must match the same physical cable.
    const variants = product.variants.filter((v) => {
      const text = normalize(
        [...shared, v.label, v.sku, jack(v.connector), jack(v.plug)].join(" "),
      );
      return terms.every((term) => text.includes(term));
    });
    return variants.length
      ? [{ product, match: { ...product, variants } }]
      : [];
  });
  return (
    <section id="catalog" className="catalog" aria-labelledby="catalog-title">
      <div className="title-row">
        <h2 id="catalog-title">
          Каталог<sup aria-live="polite">{list.length}</sup>
        </h2>
        <label>
          <Search size={19} />
          <input
            aria-label="Найти товар"
            id="search"
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="Найти товар"
          />
        </label>
      </div>
      <div className="categories" role="group" aria-label="Категории">
        {["", ...new Set(products.map((p) => p.category))].map((k) => (
          <button
            key={k}
            aria-pressed={filter === k}
            onClick={() => filterBy(k)}
          >
            {categories[k] || category[k] || "Все"}
          </button>
        ))}
      </div>
      <div className="cards">
        {list.map(({ product: p, match }) => (
          <article className="product-card" key={p.slug}>
            <button
              className="open-product"
              onClick={() => show(p, initial(match))}
              aria-haspopup="dialog"
            >
              <span className="photo">
                <img loading="lazy" src={art(p, true)} alt="" />
              </span>
              <span className="card-title">
                <strong>{title(p)}</strong>
                <span>{price(match)}</span>
              </span>
              <small>{subtitle(match)}</small>
            </button>
            {hasStudio && supported(p) && (
              <button
                className="quick-fit"
                aria-label={"Примерить в 3D " + title(p)}
                onClick={() => fit(p, initial(match))}
              >
                <span>
                  <Box size={16} />
                  3D
                </span>
              </button>
            )}
          </article>
        ))}
      </div>
      {!list.length && (
        <div className="empty-catalog">
          <p>Ничего не найдено</p>
          <button
            onClick={() => {
              filterBy("");
              search("");
            }}
          >
            <X size={16} /> Сбросить фильтры
          </button>
        </div>
      )}
    </section>
  );
}
