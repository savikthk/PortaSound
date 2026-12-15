import { initial, supported, type Product, type Variant } from "./catalog";
export type Selection = { head: string; wire: string };
export type SetView = {
  phones: string;
  cable: string;
  blue: boolean;
  plug?: string;
};

function group(products: Product[], category: string) {
  return products.filter((p) => p.category === category && supported(p));
}
function goods(products: Product[], sku?: string) {
  return products.find((p) => p.variants.some((v) => v.sku === sku));
}
export function wires(products: Product[], head: Variant) {
  return group(products, "cable")
    .map((p) => ({
      ...p,
      variants: p.variants.filter((v) => v.connector === head.connector),
    }))
    .filter((p) => p.variants.length);
}
export function best(p: Product, plug?: string) {
  return p.variants.find((v) => v.plug === plug && v.in_stock) || initial(p);
}
export function choose(
  products: Product[],
  product?: Product,
  variant?: Variant,
): Selection {
  const candidates = group(products, "iem")
    .flatMap((p) => p.variants)
    .filter((v) => !variant || variant.connector === v.connector);
  const head =
    product?.category === "iem"
      ? variant
      : candidates.find((v) => v.in_stock) || candidates[0];
  if (!head) return { head: "", wire: "" };
  const options = wires(products, head);
  const matching = options.find((p) => p.variants.some((v) => v.in_stock));
  const wire =
    product?.category === "cable"
      ? variant
      : matching && best(matching, head.plug);
  return { head: head.sku, wire: wire?.sku || "" };
}
export function resolve(products: Product[], s: Selection) {
  const heads = group(products, "iem");
  const hp = goods(heads, s.head) || heads[0];
  const head = hp.variants.find((v) => v.sku === s.head) || initial(hp);
  const cables = wires(products, head);
  const cp = goods(cables, s.wire);
  const wire = cp?.variants.find((v) => v.sku === s.wire);
  const price = head.price_kopecks + (wire?.price_kopecks || 0);
  const view: SetView = {
    phones: hp.slug,
    cable: cp?.slug || "",
    plug: wire?.plug,
    blue: head.sku === "REED-BLUE",
  };
  return { heads, hp, head, cables, cp, wire, price, view };
}
export function swapHead(
  products: Product[],
  old: Selection,
  next: Variant,
): Selection {
  const options = wires(products, next);
  const current = resolve(products, old);
  if (!current.wire) return { head: next.sku, wire: "" };
  const preferred = options.find((c) => c.slug === current.cp?.slug);
  if (preferred)
    return { head: next.sku, wire: best(preferred, current.wire.plug).sku };
  // Do not silently substitute a different cable.
  return { head: next.sku, wire: "" };
}
