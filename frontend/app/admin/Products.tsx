import { useEffect, useRef, useState, type FormEvent } from "react";
import { artOrder, category, jack } from "../../components/catalog";
import { price, request, RequestError } from "./client";
import s from "./admin.module.css";

type Variant = {
  sku: string;
  label: string;
  connector: string;
  plug: string;
  active: boolean;
  price_kopecks: number;
  stock: number;
  verified_for: string[];
};
export type Product = {
  slug: string;
  brand: string;
  model: string;
  category: string;
  active: boolean;
  revision: number;
  photo?: string;
  description: string;
  specs: Record<string, string | number>;
  variants: Variant[];
};
const title = (p: Product) => p.brand + " " + p.model;

function Cover({
  item,
  token,
  file,
}: {
  item?: Product;
  token: string;
  file?: File;
}) {
  const [url, setURL] = useState("");
  const slug = item?.slug;
  const photo = item?.photo;
  useEffect(() => {
    setURL("");
    const controller = new AbortController();
    let source = "";
    function preview(blob: Blob) {
      if (controller.signal.aborted) return;
      source = URL.createObjectURL(blob);
      setURL(source);
    }
    if (file) preview(file);
    else if (photo && slug) {
      fetch("/api/v1/admin/products/" + encodeURIComponent(slug) + "/photo", {
        headers: { Authorization: "Bearer " + token },
        signal: controller.signal,
        cache: "no-store",
        mode: "same-origin",
        credentials: "omit",
        redirect: "error",
      })
        .then(async (res) => {
          if (res.ok) preview(await res.blob());
        })
        .catch(() => {});
    }
    return () => {
      controller.abort();
      if (source) URL.revokeObjectURL(source);
    };
  }, [slug, photo, file, token]);
  const fallback =
    !photo && slug && artOrder.includes(slug)
      ? "/art/" + slug + ".webp"
      : "/art/placeholder.svg";
  return (
    <img
      alt=""
      width="58"
      height="58"
      className={s.cover}
      src={url || fallback}
    />
  );
}

export function Products({
  products,
  token,
  edit,
}: {
  products: Product[];
  token: string;
  edit?: (p: Product) => void;
}) {
  return (
    <ul className={s.products}>
      {products.map((p) => {
        const visible = p.variants.filter((v) => v.active);
        const variants = visible.length ? visible : p.variants;
        const minPrice = Math.min(...variants.map((v) => v.price_kopecks));
        return (
          <li key={p.slug}>
            <Cover token={token} item={p} />
            <div>
              <strong>{title(p)}</strong>
              <small>
                {category[p.category]} · {p.slug}
              </small>
            </div>
            <div>
              {visible.length && p.active ? "На витрине" : "Скрыт"}
              <small>Вариантов · {p.variants.length}</small>
            </div>
            <div>
              {variants.some((v) => v.price_kopecks !== minPrice) ? "от " : ""}
              {price(minPrice)}
              <small>
                Остаток · {p.variants.reduce((count, v) => count + v.stock, 0)}{" "}
                шт.
              </small>
            </div>
            {edit && (
              <button
                className={s.link}
                type="button"
                aria-label={"Изменить " + title(p)}
                onClick={() => edit(p)}
              >
                Изменить
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const features: Record<string, string> = {
  driver: "Тип драйвера",
  configuration: "Конфигурация",
  driver_mm: "Диаметр драйвера, мм",
  impedance_ohm: "Импеданс, Ом",
  sensitivity_db_mw: "Чувствительность, дБ/мВт",
  length_cm: "Длина, см",
  cores: "Число жил",
  material: "Материал",
  pcm_khz: "Частота PCM, кГц",
  output: "Выход",
  pairs: "Количество пар",
};

type EditorProps = {
  token: string;
  product?: Product;
  close: (message?: string) => void;
  logout: (message: string) => void;
};

function makeProduct(
  data: FormData,
  product: Product | undefined,
  variants: number[],
  specs: number[],
  kind: string,
) {
  const text = (key: string) => String(data.get(key) ?? "").trim();
  const entries = specs.map((id) => {
    const name = text("feature" + id);
    const value = text("value" + id);
    if (!name || !value)
      throw new Error("Заполните или удалите пустые характеристики.");
    const previous = product?.specs[name];
    const numeric =
      typeof previous === "number" ||
      (previous === undefined && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value));
    return [
      name,
      numeric && Number.isFinite(Number(value)) ? Number(value) : value,
    ];
  });
  const props = Object.fromEntries(entries);
  if (Object.keys(props).length !== entries.length)
    throw new Error("Названия характеристик должны быть разными.");
  const items = variants.map((id) => {
    const prev = product?.variants[id];
    const price = Math.round(
      Number(text("price" + id).replace(",", ".")) * 100,
    );
    if (!Number.isSafeInteger(price) || price < 1 || price > 1_000_000_000)
      throw new Error("Цена должна быть от 0,01 до 10 000 000 ₽.");
    return {
      sku: text("sku" + id),
      label: text("label" + id),
      price_kopecks: price,
      connector: prev ? prev.connector : text("connector" + id),
      plug: prev ? prev.plug : text("plug" + id),
      active: data.has("visible" + id),
      ...(prev ? {} : { initial_stock: Number(text("stock" + id)) }),
      ...(kind === "cable"
        ? { verified_for: data.getAll("compatible" + id) }
        : {}),
    };
  });
  if (new Set(items.map((v) => v.sku)).size !== items.length)
    throw new Error("Для каждого варианта нужен отдельный артикул.");
  if (data.has("active") && !items.some((v) => v.active))
    throw new Error(
      "Выберите хотя бы один вариант для продажи или скройте модель.",
    );
  return {
    slug: text("slug"),
    brand: text("brand"),
    model: text("model"),
    category: kind,
    description: text("description"),
    active: data.has("active"),
    revision: product?.revision ?? 0,
    specs: props,
    variants: items,
  };
}

export function Editor({ token, product, close, logout }: EditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [kind, setKind] = useState(product?.category ?? "iem");
  const [file, setFile] = useState<File>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [models, setModels] = useState<Product[]>();
  const [loadError, setLoadError] = useState("");
  const [variants, setVariants] = useState(
    product?.variants.map((_, i) => i) ?? [0],
  );
  const entries = Object.entries(product?.specs ?? {});
  const [specs, setSpecs] = useState(entries.map((_, i) => i));
  const nextId = useRef(Math.max(entries.length, variants.length));
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      controller.current?.abort();
      el.close();
    };
  }, []);
  useEffect(() => {
    if (kind !== "cable") return;
    setModels(undefined);
    const abort = new AbortController();
    setLoadError("");
    async function load() {
      const options: Product[] = [];
      for (let offset = 0; ; offset += 100) {
        const page: { items: Product[]; has_more: boolean } = await request(
          token,
          "products?limit=100&offset=" + offset,
          abort.signal,
        );
        options.push(
          ...page.items.filter(
            (p) => p.category === "iem" || p.category === "headphones",
          ),
        );
        if (!page.has_more) break;
      }
      if (!abort.signal.aborted) setModels(options);
    }
    load().catch((err: RequestError) => {
      if (abort.signal.aborted) return;
      if (err.endsSession) logout(err.message);
      else
        setLoadError(
          "Не удалось загрузить совместимые модели. Откройте редактор заново.",
        );
    });
    return () => abort.abort();
  }, [kind, token, logout]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (kind === "cable" && !models)) return;
    const data = new FormData(event.currentTarget);
    const abort = new AbortController();
    controller.current = abort;
    setPending(true);
    setError("");
    let saved: Product | undefined;
    try {
      const body = makeProduct(data, product, variants, specs, kind);
      const result: Product = await request(
        token,
        "products",
        abort.signal,
        body,
      );
      saved = result;
      if (file)
        await request(
          token,
          "products/" + result.slug + "/photo",
          abort.signal,
          file,
          undefined,
          result.revision,
        );
      if (!abort.signal.aborted) close(title(result) + " · Товар сохранён.");
    } catch (err) {
      if (abort.signal.aborted) return;
      const failure = err as RequestError;
      if (failure.endsSession) {
        logout(failure.message);
        return;
      }
      if (saved) {
        close(
          title(saved) +
            " · Товар сохранён. Не удалось подтвердить загрузку фото. " +
            failure.message +
            " Проверьте фото в списке товаров.",
        );
      } else setError(failure.message);
    } finally {
      if (!abort.signal.aborted) setPending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className={s.dialog + " " + s.editor}
      aria-labelledby="editor-heading"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close();
      }}
    >
      <form method="post" autoComplete="off" onSubmit={submit}>
        <h2 id="editor-heading">
          {product ? "Изменить товар" : "Добавить товар"}
        </h2>
        <fieldset disabled={pending}>
          <label className={s.check}>
            <input
              name="active"
              type="checkbox"
              defaultChecked={product?.active ?? true}
            />
            Показывать на витрине
          </label>
          <div className={s.fields}>
            <label className={s.field}>
              Бренд
              <input
                required
                name="brand"
                maxLength={120}
                defaultValue={product?.brand}
                placeholder="Nami"
              />
            </label>
            <label className={s.field}>
              Модель
              <input
                required
                name="model"
                maxLength={120}
                defaultValue={product?.model}
                placeholder="Yuki"
              />
            </label>
            <label className={s.field}>
              Адрес модели
              <input
                name="slug"
                required
                readOnly={!!product}
                maxLength={120}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                title="Строчные латинские буквы и цифры через дефис"
                defaultValue={product?.slug}
                placeholder="nami-yuki"
              />
            </label>
            <label className={s.field}>
              Категория
              <select
                disabled={!!product}
                value={kind}
                onChange={(event) => setKind(event.target.value)}
              >
                {Object.entries(category).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className={s.field}>
            Описание
            <textarea
              name="description"
              rows={3}
              maxLength={2000}
              defaultValue={product?.description}
            />
          </label>
          <div className={s.upload}>
            <Cover token={token} item={product} file={file} />
            <label className={s.field}>
              Главное фото
              <input
                type="file"
                accept="image/jpeg,image/png"
                onChange={(event) => {
                  const photo = event.target.files?.[0];
                  if (
                    photo &&
                    (!["image/jpeg", "image/png"].includes(photo.type) ||
                      photo.size > 5 * 1024 ** 2)
                  ) {
                    event.target.value = "";
                    setFile(undefined);
                    setError("Выберите JPEG или PNG до 5 МБ.");
                  } else {
                    setFile(photo);
                    setError("");
                  }
                }}
              />
              <small>JPEG или PNG до 5 МБ и 16 Мп</small>
            </label>
          </div>
          <h3>Характеристики</h3>
          <datalist id="spec-options">
            {Object.entries(features).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </datalist>
          {specs.map((id) => (
            <div key={id} className={s.feature}>
              <label className={s.field}>
                {Object.hasOwn(features, entries[id]?.[0])
                  ? features[entries[id][0]]
                  : "Характеристика"}
                <input
                  name={"feature" + id}
                  required
                  list="spec-options"
                  maxLength={60}
                  defaultValue={entries[id]?.[0]}
                />
              </label>
              <label className={s.field}>
                Значение
                <input
                  name={"value" + id}
                  required
                  maxLength={300}
                  defaultValue={entries[id]?.[1]}
                />
              </label>
              <button
                type="button"
                className={s.link}
                onClick={() => setSpecs(specs.filter((i) => i !== id))}
              >
                Убрать
              </button>
            </div>
          ))}
          <button
            type="button"
            className={s.link}
            disabled={specs.length >= 40}
            onClick={() => setSpecs([...specs, nextId.current++])}
          >
            + Добавить характеристику
          </button>
          <h3>Варианты товара</h3>
          <p className={s.muted}>
            Для другого разъёма или штекера создайте новый артикул. Остатки
            существующих вариантов меняются в разделе «Остатки».
          </p>
          <datalist id="connectors">
            {["2pin-0.78", "mmcx"].map((key) => (
              <option key={key} value={key}>
                {jack(key)}
              </option>
            ))}
          </datalist>
          <datalist id="plugs">
            {["3.5mm", "4.4mm", "usb-c"].map((key) => (
              <option key={key} value={key}>
                {jack(key)}
              </option>
            ))}
          </datalist>
          {variants.map((id, index) => {
            const v = product?.variants[id];
            return (
              <section key={id} className={s.variant}>
                <strong>Вариант {index + 1}</strong>
                <label className={s.check}>
                  <input
                    name={"visible" + id}
                    type="checkbox"
                    defaultChecked={v?.active ?? true}
                  />
                  В продаже
                </label>
                <div className={s.fields}>
                  <label className={s.field}>
                    Артикул
                    <input
                      name={"sku" + id}
                      required
                      readOnly={!!v}
                      defaultValue={v?.sku}
                      pattern="[A-Z0-9][A-Z0-9._\-]*"
                      maxLength={64}
                      placeholder="YUKI-WHITE"
                      title="Заглавные латинские буквы, цифры, дефис, точка или подчёркивание"
                    />
                  </label>
                  <label className={s.field}>
                    Название варианта
                    <input
                      name={"label" + id}
                      required
                      maxLength={120}
                      defaultValue={v?.label}
                      placeholder="Белые"
                    />
                  </label>
                  <label className={s.field}>
                    Цена, ₽
                    <input
                      name={"price" + id}
                      required
                      inputMode="decimal"
                      pattern="[0-9]+([.,][0-9]{1,2})?"
                      defaultValue={v && v.price_kopecks / 100}
                    />
                  </label>
                  <label className={s.field}>
                    {v ? "Остаток, шт." : "Начальный остаток, шт."}
                    <input
                      type="number"
                      min={0}
                      max={1000000}
                      name={"stock" + id}
                      required
                      readOnly={!!v}
                      defaultValue={v?.stock ?? 0}
                    />
                  </label>
                  <label className={s.field}>
                    Разъём
                    <input
                      name={"connector" + id}
                      maxLength={120}
                      list="connectors"
                      readOnly={!!v}
                      defaultValue={v?.connector || ""}
                    />
                  </label>
                  <label className={s.field}>
                    Штекер
                    <input
                      name={"plug" + id}
                      maxLength={120}
                      list="plugs"
                      readOnly={!!v}
                      defaultValue={v?.plug || ""}
                    />
                  </label>
                </div>
                {kind === "cable" && (
                  <div className={s.compatible}>
                    <strong>Проверенная совместимость</strong>
                    {loadError ? (
                      <p role="alert">{loadError}</p>
                    ) : !models ? (
                      <p>Загружаем наушники…</p>
                    ) : !models.length ? (
                      <p>В каталоге пока нет наушников.</p>
                    ) : (
                      models.map((model) => (
                        <label key={model.slug} className={s.check}>
                          <input
                            name={"compatible" + id}
                            type="checkbox"
                            value={model.slug}
                            defaultChecked={v?.verified_for?.includes(
                              model.slug,
                            )}
                          />
                          {title(model)}
                          {!model.active && " · Скрыты"}
                        </label>
                      ))
                    )}
                  </div>
                )}
                {!v && variants.length > 1 && (
                  <button
                    type="button"
                    className={s.link}
                    onClick={() =>
                      setVariants(variants.filter((i) => i !== id))
                    }
                  >
                    Убрать вариант
                  </button>
                )}
              </section>
            );
          })}
          <button
            type="button"
            className={s.link}
            disabled={variants.length >= 50}
            onClick={() => setVariants([...variants, nextId.current++])}
          >
            + Добавить вариант
          </button>
        </fieldset>
        <div className={s.editorBottom}>
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          <div className={s.actions}>
            <button
              type="button"
              disabled={pending}
              className={s.link}
              onClick={() => close()}
            >
              Отмена
            </button>
            <button
              type="submit"
              className={s.primary}
              disabled={pending || (kind === "cable" && !models)}
            >
              {pending ? "Сохранение…" : "Сохранить товар"}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
