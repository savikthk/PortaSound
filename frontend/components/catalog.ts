export type Variant = {
  sku: string;
  label: string;
  connector?: string;
  plug?: string;
  price_kopecks: number;
  in_stock: boolean;
};
export type Product = {
  slug: string;
  brand: string;
  model: string;
  category: string;
  description: string;
  photo?: string;
  specs: Record<string, string | number>;
  variants: Variant[];
};
export type StockItem = { product: Product; variant: Variant };
export type Line = {
  sku: string;
  quantity: number;
  expected_unit_price_kopecks: number;
};
export const artOrder = [
  "nami-yuki",
  "nami-kiri",
  "nami-reed",
  "nami-tide",
  "ito-sumi",
  "ito-aka",
  "ito-aoi",
  "ito-line",
  "ito-loop",
  "nami-drop",
  "ito-foam",
];
export const supported = (p: Product) =>
  artOrder.includes(p.slug) && ["iem", "cable"].includes(p.category);
export const category: Record<string, string> = {
  iem: "Внутриканальные наушники",
  cable: "Сменный кабель",
  dac: "Портативный ЦАП",
  headphones: "Полноразмерные наушники",
  accessory: "Аксессуары",
};
export const art = (p: Product, catalog = false) =>
  p.photo ||
  (artOrder.includes(p.slug)
    ? "/art/" +
      p.slug +
      (catalog && p.slug === "nami-reed" ? "-studio" : "") +
      ".webp"
    : "/art/placeholder.svg");
export const title = (p: Product) => p.brand + " " + p.model;
export const money = (price: number) =>
  (price / 100)
    .toLocaleString("ru-RU", {
      minimumFractionDigits: price % 100 === 0 ? 0 : 2,
    })
    .replace(/(\d)(?=\d{3}(?:,|$))/, "$1 ") + " ₽";
export const initial = (p: Product) =>
  p.variants.find((v) => v.in_stock) || p.variants[0];
const jacks = new Map([
  ["2pin-0.78", "2-pin 0,78 мм"],
  ["mmcx", "MMCX"],
  ["3.5mm", "3,5 мм"],
  ["4.4mm", "4,4 мм"],
  ["usb-c", "USB-C"],
]);
export const jack = (s?: string) => jacks.get(s || "") ?? s;
export function specs(p: Product, v: Variant) {
  const a = p.specs;
  const rows: [string, string][] = [];
  if (a.configuration || a.driver_mm || a.driver)
    rows.push([
      "Драйвер",
      a.configuration
        ? String(a.configuration)
        : [
            a.driver === "dynamic" ? "Динамический" : a.driver,
            a.driver_mm && a.driver_mm + " мм",
          ]
            .filter(Boolean)
            .join(", "),
    ]);
  if (a.impedance_ohm) rows.push(["Импеданс", a.impedance_ohm + " Ом"]);
  if (a.length_cm) rows.push(["Длина", a.length_cm + " см"]);
  if (a.cores) rows.push(["Число жил", String(a.cores)]);
  if (a.pcm_khz) rows.push(["Частота PCM", a.pcm_khz + " кГц"]);
  if (a.output) rows.push(["Выход", jack(String(a.output))!]);
  if (v.connector) rows.push(["Разъём", jack(v.connector)!]);
  if (v.plug) rows.push(["Штекер", jack(v.plug)!]);
  if (a.sensitivity_db_mw)
    rows.push(["Чувствительность", a.sensitivity_db_mw + " дБ/мВт"]);
  if (a.pairs) rows.push(["Число пар", String(a.pairs)], ["Размер", v.label]);
  if (a.material)
    rows.push([
      "Материал",
      a.material === "foam" ? "Пена с памятью" : String(a.material),
    ]);
  const known = new Set([
    "configuration",
    "driver_mm",
    "driver",
    "impedance_ohm",
    "length_cm",
    "cores",
    "pcm_khz",
    "output",
    "sensitivity_db_mw",
    "pairs",
    "material",
  ]);
  for (const [label, value] of Object.entries(a)) {
    if (!known.has(label) && !rows.some(([key]) => key === label)) {
      rows.push([label, String(value)]);
    }
  }
  return rows;
}
