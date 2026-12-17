"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Check, Truck, Store } from "lucide-react";
import { art, money, title, type Line, type Product } from "./catalog";
import s from "./Cart.module.css";

// LAN previews over HTTP may lack randomUUID. Keep cryptographic randomness.
function checkoutKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

type Props = {
  items: Line[];
  products: Product[];
  change: (sku: string, delta: number) => void;
  clear: () => void;
  close: () => void;
  checkout: boolean;
  setCheckout: (next: boolean) => void;
};

// Retain only the cart signature and retry key if the drawer closes mid-request.
const attempts = new Map<string, string>();
const errors: Record<string, string> = {
  invalid_order: "Проверьте имя, телефон и количество товаров.",
  item_unavailable:
    "Не хватает товара на складе. Уменьшите количество или удалите позицию.",
  price_changed: "Цена изменилась. Обновите страницу и заново добавьте товар.",
  idempotency_key_reused:
    "Этот заказ уже был отправлен с другими данными. Уточните его статус у продавца.",
};

export default function Cart({
  items,
  products,
  change,
  clear,
  close,
  checkout,
  setCheckout,
}: Props) {
  const request = useRef<AbortController | null>(null);
  const [delivery, choose] = useState<"pickup" | "courier">("pickup");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{
    id: string;
    total_kopecks: number;
  } | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const lines = items.map((line) => {
    const product = products.find((p) =>
      p.variants.some((v) => v.sku === line.sku),
    );
    const variant = product?.variants.find((v) => v.sku === line.sku);
    return { ...line, product, variant };
  });
  const blocked = lines.some(
    (l) =>
      !l.variant?.in_stock ||
      l.variant.price_kopecks !== l.expected_unit_price_kopecks,
  );
  const total = items.reduce(
    (sum, item) => sum + item.quantity * item.expected_unit_price_kopecks,
    0,
  );

  function update(sku: string, delta: number) {
    setError("");
    change(sku, delta);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checkout || request.current || blocked || !items.length) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get("name") ?? "").trim();
    let phone = String(fields.get("phone") ?? "").replace(/[()\s.-]/g, "");
    if (/^8\d{10}$/.test(phone)) phone = "+7" + phone.slice(1);
    else if (/^7\d{10}$/.test(phone)) phone = "+" + phone;
    if (!name) return setError("Укажите имя.");
    if (!/^\+[1-9]\d{7,14}$/.test(phone))
      return setError(
        "Введите телефон с кодом страны, например +7 900 000-00-00.",
      );

    const city = String(fields.get("city") ?? "").trim();
    const address = String(fields.get("address") ?? "").trim();
    if (delivery === "courier" && (!city || !address))
      return setError("Заполните город и адрес доставки.");
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    const signature = JSON.stringify(
      [...items].sort((a, b) => a.sku.localeCompare(b.sku)),
    );
    try {
      const key = attempts.get(signature) ?? checkoutKey();
      attempts.set(signature, key);
      const response = await fetch("/api/v1/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(12000),
        ]),
        body: JSON.stringify({
          name,
          phone,
          items,
          delivery,
          ...(delivery === "courier" ? { city, address } : {}),
        }),
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        if (response.status < 500 && result.error !== "idempotency_key_reused")
          attempts.delete(signature);
        setError(
          errors[result.error] ??
            "Не удалось подтвердить заказ. Повторите отправку с теми же данными.",
        );
        return;
      }
      if (!result.id || typeof result.total_kopecks !== "number")
        throw new Error();
      attempts.delete(signature);
      if (result.status === "cancelled") {
        setError(
          "Этот заказ уже отменён. Чтобы оформить новый, отправьте заявку ещё раз.",
        );
        return;
      }
      form.reset();
      setReceipt({ id: result.id, total_kopecks: result.total_kopecks });
      clear();
    } catch {
      if (!controller.signal.aborted)
        setError(
          "Нет подтверждения от сервера. Повторите отправку с теми же данными.",
        );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      request.current = null;
    }
  }

  if (receipt && !items.length)
    return (
      <div className={s.state} role="status">
        <Check size={44} className={s.success} />
        <h3>Заказ № {receipt.id.slice(0, 8).toUpperCase()} принят</h3>
        <p>
          Товары на сумму {money(receipt.total_kopecks)} в резерве.{" "}
          {delivery === "courier"
            ? "Свяжемся с вами, чтобы уточнить стоимость доставки и способ оплаты."
            : "Свяжемся с вами, чтобы согласовать место, время самовывоза и оплату."}
        </p>
        <button className={s.cta} type="button" onClick={close}>
          Продолжить покупки
        </button>
      </div>
    );
  if (!items.length)
    return (
      <div className={s.state}>
        <p>В корзине пока нет товаров.</p>
        <button className={s.cta} type="button" onClick={close}>
          К покупкам
        </button>
      </div>
    );

  return (
    <form className={s.cart} method="post" onSubmit={submit} autoComplete="off">
      <div hidden={checkout}>
        {lines.map(
          ({
            sku,
            quantity,
            product,
            variant,
            expected_unit_price_kopecks: price,
          }) => (
            <div key={sku} className={s.line}>
              {product && (
                <img src={art(product, true)} width="76" height="84" alt="" />
              )}
              <div className={s.details}>
                <div className={s.row}>
                  <strong>{product ? title(product) : sku}</strong>
                  <strong>{money(price * quantity)}</strong>
                </div>
                <small>{variant?.label ?? "Позиция недоступна"}</small>
                {!variant?.in_stock ? (
                  <small className={s.error}>Нет в наличии</small>
                ) : (
                  variant.price_kopecks !== price && (
                    <small className={s.error}>
                      Новая цена {money(variant.price_kopecks)}. Добавьте товар
                      заново.
                    </small>
                  )
                )}
                <div className={s.row}>
                  <div className={s.counter}>
                    <button
                      type="button"
                      aria-label={"Уменьшить количество " + sku}
                      disabled={busy || quantity <= 1}
                      onClick={() => update(sku, -1)}
                    >
                      −
                    </button>
                    <span>{quantity}</span>
                    <button
                      type="button"
                      aria-label={"Увеличить количество " + sku}
                      disabled={busy || quantity >= 20}
                      onClick={() => update(sku, 1)}
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    className={s.remove}
                    disabled={busy}
                    onClick={() => update(sku, -quantity)}
                  >
                    Удалить
                  </button>
                </div>
              </div>
            </div>
          ),
        )}
        <div className={s.total} aria-live="polite">
          <span>Итого</span>
          <strong>{money(total)}</strong>
        </div>
        <button
          type="button"
          className={s.cta}
          disabled={blocked}
          onClick={() => setCheckout(true)}
        >
          Перейти к оформлению
        </button>
      </div>
      <fieldset
        className={s.step}
        hidden={!checkout}
        disabled={!checkout || busy}
      >
        <button
          className={s.back}
          type="button"
          onClick={() => {
            setError("");
            setCheckout(false);
          }}
        >
          <ArrowLeft size={16} />
          Изменить корзину
        </button>
        <h4>Контакты</h4>
        <label>
          Имя
          <input name="name" autoComplete="name" maxLength={100} required />
        </label>
        <label>
          Телефон
          <input
            type="tel"
            name="phone"
            autoComplete="tel"
            maxLength={25}
            placeholder="+7 900 000-00-00"
            required
          />
        </label>
        <h4>Как получить заказ</h4>
        <div className={s.options}>
          {(["pickup", "courier"] as const).map((method) => (
            <button
              type="button"
              key={method}
              aria-pressed={delivery === method}
              onClick={() => {
                choose(method);
                setError("");
              }}
            >
              {method === "pickup" ? <Store size={19} /> : <Truck size={19} />}
              {method === "pickup" ? "Самовывоз" : "Курьер"}
            </button>
          ))}
        </div>
        <fieldset
          className={s.step}
          hidden={delivery !== "courier"}
          disabled={delivery !== "courier"}
        >
          <label>
            Город
            <input
              name="city"
              autoComplete="address-level2"
              maxLength={100}
              required
            />
          </label>
          <label>
            Адрес
            <input
              name="address"
              autoComplete="street-address"
              placeholder="Улица, дом, квартира"
              maxLength={300}
              required
            />
          </label>
        </fieldset>
        <p>
          {delivery === "courier"
            ? "Стоимость доставки уточнит продавец. Она не входит в сумму товаров."
            : "Место и время самовывоза согласуем по телефону."}
        </p>
        <h4>Ваш заказ</h4>
        {lines.map((line) => (
          <div key={line.sku} className={s.summary}>
            {line.product && <img src={art(line.product, true)} alt="" />}
            <div>
              {line.product ? title(line.product) : line.sku}
              <small>
                {line.variant?.label} · {line.quantity} шт.
              </small>
            </div>
            <strong>
              {money(line.quantity * line.expected_unit_price_kopecks)}
            </strong>
          </div>
        ))}
        <div className={s.total}>
          <span>За товары</span>
          <strong>{money(total)}</strong>
        </div>
        <p>
          Сейчас деньги не списываются. Продавец свяжется с вами для
          подтверждения заказа и оплаты.
        </p>
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <button className={s.cta} type="submit" disabled={busy || blocked}>
          {busy ? "Оформляем…" : "Оформить заказ"}
        </button>
      </fieldset>
    </form>
  );
}
