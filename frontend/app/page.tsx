import { origin } from "../server";
import { storeName } from "../brand";
import Store from "../components/Store";
import { artOrder, supported, type Product } from "../components/catalog";
import "./store.css";
import "./looks.css";
import "./fonts.css";
import "./typography.css";

export const dynamic = "force-dynamic";
async function products(filter = "") {
  const list: Product[] = [];
  for (let offset = 0; ; offset += 100) {
    const res = await fetch(
      origin + "/api/v1/products?limit=100&offset=" + offset + filter,
      { cache: "no-store", signal: AbortSignal.timeout(6000) },
    );
    if (!res.ok) throw Error("catalog unavailable");
    const page: { items: Product[]; has_more: boolean } = await res.json();
    list.push(...page.items);
    if (!page.has_more) return list;
  }
}
export default async function Page() {
  let catalog: Product[] = [];
  let verified: Record<string, string[]> = {};
  let failed = false;
  try {
    catalog = await products();
    const rank = (slug: string) =>
      artOrder.includes(slug) ? artOrder.indexOf(slug) : 100;
    catalog.sort((a, b) => rank(a.slug) - rank(b.slug));
    verified = Object.fromEntries(
      await Promise.all(
        catalog
          .filter((p) => p.category === "iem" && supported(p))
          .map(async (p) => {
            const cables = await products("&compatible_with=" + p.slug).catch(
              () => [],
            );
            return [
              p.slug,
              cables.flatMap((c) => c.variants.map((v) => v.sku)),
            ] as const;
          }),
      ),
    );
  } catch {
    failed = true;
  }
  if (!catalog.length)
    return (
      <main className="pending">
        <h1>{storeName}</h1>
        <p>
          {failed
            ? "Каталог временно недоступен."
            : "В каталоге пока нет товаров."}
        </p>
        <a href="/">Обновить</a>
      </main>
    );
  return <Store products={catalog} verified={verified} />;
}
