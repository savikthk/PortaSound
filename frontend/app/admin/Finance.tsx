"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { request, RequestError, price, date } from "./client";
import s from "./admin.module.css";
import f from "./finance.module.css";

type Props = {
  token: string;
  logout: (message: string) => void;
  refresh: number;
};
type Quote = { date: string; micros: number };
type Stock = {
  sku: string;
  brand: string;
  model: string;
  label: string;
  stock: number;
  price_kopecks: number;
};
type Purchase = {
  sku: string;
  quantity: number;
  currency: string;
  unit_minor: number;
  rate_micros: number;
  rate_source: string;
  rate_date: string;
  extra_kopecks: number;
  note: string;
};
type Lot = Purchase & {
  created_at: string;
  total_kopecks: number;
  stock: number;
};
type Day = { date: string; revenue_kopecks: number; completed: number };
type Report = {
  from: string;
  to: string;
  completed: number;
  units_sold: number;
  revenue_kopecks: number;
  average_order_kopecks: number;
  purchases_kopecks: number;
  cost_kopecks: number | null;
  gross_profit_kopecks: number | null;
  unknown_cost_units: number;
  stock_units: number;
  known_stock_cost_kopecks: number;
  unknown_stock_units: number;
  daily: Day[];
  top: {
    sku: string;
    name: string;
    units_sold: number;
    revenue_kopecks: number;
    stock: number;
  }[];
};
const calendar = (day: string) => day.split("-").reverse().join(".");
const fx = (micros: number) =>
  (micros / 1e6).toLocaleString("ru-RU", { maximumFractionDigits: 6 });
function decimal(input: string, places = 2) {
  const value = input.trim().replace(",", ".");
  if (!/^\d{1,10}(\.\d+)?$/.test(value)) return 0;
  const [whole, fraction = ""] = value.split(".");
  return fraction.length > places
    ? 0
    : Number(whole + fraction.padEnd(places, "0"));
}
function useData<T>(
  { token, logout }: Props,
  path: string,
  version: string,
): { data?: T; error?: string } {
  const [state, set] = useState<{ key: string; data?: T; error?: string }>();
  const key = path + "#" + version;
  useEffect(() => {
    if (!path) return;
    const ctrl = new AbortController();
    request(token, path, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) set({ key, data });
      })
      .catch((e: RequestError) => {
        if (ctrl.signal.aborted) return;
        if (e.endsSession) logout(e.message);
        else set({ key, error: e.message });
      });
    return () => ctrl.abort();
  }, [key, path, token, logout]);
  return state?.key === key ? state : {};
}

export function Purchases(props: Props) {
  const [sku, setSku] = useState("");
  const [items, setItems] = useState<Stock[]>([]);
  const [stockError, setStockError] = useState("");
  const [mode, setMode] = useState("cbr");
  const [manual, setManual] = useState("");
  const [qty, setQty] = useState("1");
  const [unit, setUnit] = useState("");
  const [extra, setExtra] = useState("");
  const [note, setNote] = useState("");
  const [page, setPage] = useState(0);
  const [revision, reload] = useState(0);
  const [tick, refreshRate] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{
    key: string;
    body: Purchase;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef<AbortController | null>(null);
  const { token, logout, refresh } = props;
  useEffect(() => () => saving.current?.abort(), []);
  useEffect(() => {
    const ctrl = new AbortController();
    setStockError("");
    async function load() {
      const rows: Stock[] = [];
      for (let offset = 0; ; offset += 100) {
        const list = await request(
          token,
          "stock?limit=100&offset=" + offset,
          ctrl.signal,
        );
        rows.push(...list.items);
        if (!list.has_more || ctrl.signal.aborted) break;
      }
      if (!ctrl.signal.aborted) setItems(rows);
    }
    load().catch((e: RequestError) => {
      if (!ctrl.signal.aborted) {
        if (e.endsSession) logout(e.message);
        else setStockError(e.message);
      }
    });
    return () => ctrl.abort();
  }, [token, logout, refresh, revision]);
  const history = useData<{ items: Lot[]; has_more: boolean }>(
    props,
    "purchases?limit=12&offset=" + page * 12,
    refresh + "-" + revision,
  );
  const quote = useData<Quote>(
    props,
    mode === "cbr" ? "cny" : "",
    refresh + "-" + tick,
  );
  const item = items.find((i) => i.sku === sku);
  const quantity = decimal(qty, 0),
    unitMinor = decimal(unit),
    fees = decimal(extra);
  const rate =
    mode === "rub"
      ? 1000000
      : mode === "manual"
        ? decimal(manual, 6)
        : (quote.data?.micros ?? 0);
  const valid =
    quantity >= 1 &&
    quantity <= 1e6 &&
    unitMinor > 0 &&
    unitMinor <= 1e9 &&
    rate > 0 &&
    rate <= 1e9 &&
    fees <= 1e9 &&
    (!extra.trim() || fees > 0 || /^0+([.,]0{1,2})?$/.test(extra.trim()));
  const goods = valid
    ? Number(
        (BigInt(unitMinor) * BigInt(quantity) * BigInt(rate) + 500000n) /
          1000000n,
      )
    : 0;
  const total = goods + fees;
  const ready = valid && total >= quantity && total <= quantity * 1e9;
  const per = ready ? Math.round(total / quantity) : 0;
  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving.current || (!pending && (!ready || !item))) return;
    const attempt = pending ?? {
      key: crypto.randomUUID(),
      body: {
        sku,
        quantity,
        currency: mode === "rub" ? "RUB" : "CNY",
        unit_minor: unitMinor,
        rate_micros: rate,
        rate_date: mode === "cbr" ? quote.data!.date : "",
        rate_source: mode,
        extra_kopecks: fees,
        note: note.trim(),
      },
    };
    const ctrl = new AbortController();
    saving.current = ctrl;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const lot: Lot = await request(
        token,
        "purchases",
        ctrl.signal,
        attempt.body,
        attempt.key,
      );
      if (ctrl.signal.aborted) return;
      setPending(null);
      setPage(0);
      reload((n) => n + 1);
      setUnit("");
      setExtra("");
      setNote("");
      setQty("1");
      setMessage(
        "Закупка " +
          lot.sku +
          " записана. Принято " +
          lot.quantity +
          " шт. на " +
          price(lot.total_kopecks) +
          ".",
      );
    } catch (err) {
      if (ctrl.signal.aborted) return;
      const ex = err as RequestError;
      if (ex.endsSession) return logout(ex.message);
      if (ex.uncertain || (pending && ex.code === "rate_limit")) {
        setPending(attempt);
        setError(
          "Нет подтверждения. Повторите этот же запрос или проверьте историю перед новой закупкой.",
        );
        reload((n) => n + 1);
      } else {
        setPending(null);
        setError(ex.message);
      }
    } finally {
      saving.current = null;
      setBusy(false);
    }
  }
  return (
    <>
      <form onSubmit={save} className={f.entry}>
        <fieldset className={f.fields} disabled={busy || !!pending}>
          <label className={s.field + " " + f.full}>
            Товар и вариант
            <select
              required
              value={sku}
              onChange={(e) => setSku(e.target.value)}
            >
              <option value="">Выберите артикул</option>
              {items.map((i) => (
                <option key={i.sku} value={i.sku}>
                  {i.brand} {i.model} · {i.label} · {i.sku}
                </option>
              ))}
            </select>
          </label>
          {stockError && <span role="alert">{stockError}</span>}
          <label className={s.field}>
            Валюта и курс
            <select
              value={mode}
              onChange={(e) => {
                if ((e.target.value === "rub") !== (mode === "rub"))
                  setUnit("");
                setMode(e.target.value);
              }}
            >
              <option value="cbr">Юани · ЦБ РФ</option>
              <option value="manual">Юани · свой курс</option>
              <option value="rub">Рубли</option>
            </select>
          </label>
          {mode === "manual" ? (
            <label className={s.field}>
              Рублей за 1 ¥
              <input
                required
                inputMode="decimal"
                value={manual}
                onChange={(e) => setManual(e.target.value)}
              />
            </label>
          ) : mode === "cbr" ? (
            <div className={f.exchange}>
              {quote.data ? (
                <>
                  <strong>1 ¥ = {fx(rate)} ₽</strong>
                  <small>ЦБ РФ на {calendar(quote.data.date)}</small>
                </>
              ) : (
                quote.error || "Запрашиваем курс…"
              )}
              <button
                type="button"
                className={s.link}
                onClick={() => refreshRate((n) => n + 1)}
              >
                Обновить курс
              </button>
            </div>
          ) : (
            <small>Без пересчёта валюты</small>
          )}
          <label className={s.field}>
            Цена за штуку, {mode === "rub" ? "₽" : "¥"}
            <input
              required
              inputMode="decimal"
              placeholder="0,00"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            />
          </label>
          <label className={s.field}>
            Количество, шт.
            <input
              required
              inputMode="numeric"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </label>
          <label className={s.field}>
            Расходы на партию, ₽
            <input
              inputMode="decimal"
              value={extra}
              placeholder="Доставка, комиссии"
              onChange={(e) => setExtra(e.target.value)}
            />
          </label>
          <label className={s.field}>
            Примечание
            <input
              maxLength={200}
              value={note}
              placeholder="Поставщик, накладная"
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </fieldset>
        <div className={f.bill}>
          <h2>Себестоимость единицы</h2>
          <strong>{ready ? price(per) : "—"}</strong>
          <dl>
            <dt>Товары</dt>
            <dd>{ready ? price(goods) : "—"}</dd>
            <dt>Расходы</dt>
            <dd>{ready ? price(fees) : "—"}</dd>
            <dt>Итого за партию</dt>
            <dd>{ready ? price(total) : "—"}</dd>
            {item && (
              <>
                <dt>Цена на витрине</dt>
                <dd>{price(item.price_kopecks)}</dd>
                <dt>Остаток, шт.</dt>
                <dd>
                  {item.stock}
                  {ready ? " → " + (item.stock + quantity) : ""}
                </dd>
              </>
            )}
          </dl>
          {unit && !ready && rate > 0 && (
            <p className={s.error}>
              Проверьте количество, цену и расходы. Для денег допустимы две
              цифры после запятой.
            </p>
          )}
          <small>
            Записывайте только полученный товар. Склад пополнится сразу.
          </small>
          <button
            className={s.primary}
            disabled={busy || (!pending && (!ready || !item))}
          >
            {busy
              ? "Сохраняем…"
              : pending
                ? "Повторить запрос"
                : "Принять на склад"}
          </button>
          {message && (
            <p className={s.success} role="status">
              {message}
            </p>
          )}
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
        </div>
      </form>
      <h2 className={f.title}>История закупок</h2>
      {history.data?.items.map((lot, i) => (
        <div className={f.lot} key={i}>
          <div>
            <b>{lot.sku}</b>
            <small>{date(lot.created_at)}</small>
            {lot.note && <small>{lot.note}</small>}
          </div>
          <div>
            {lot.quantity} шт. ×{" "}
            {lot.currency === "CNY"
              ? (lot.unit_minor / 100).toLocaleString("ru-RU") + " ¥"
              : price(lot.unit_minor)}
            <small>
              {lot.rate_source === "rub"
                ? "Рубли"
                : fx(lot.rate_micros) +
                  " ₽ за ¥ · " +
                  (lot.rate_source === "cbr"
                    ? "ЦБ " + calendar(lot.rate_date)
                    : "свой курс")}
            </small>
          </div>
          <div>
            {price(lot.extra_kopecks)}
            <small>Расходы</small>
          </div>
          <div>
            <b>{price(lot.total_kopecks)}</b>
            <small>
              {price(Math.round(lot.total_kopecks / lot.quantity))} за шт.
            </small>
          </div>
        </div>
      ))}
      {!history.data?.items.length && (
        <p className={s.empty}>
          {history.error ?? (history.data ? "Закупок пока нет." : "Загрузка…")}
        </p>
      )}
      {(page > 0 || history.data?.has_more) && (
        <nav className={s.pagination}>
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            ← Назад
          </button>
          <button
            disabled={!history.data?.has_more}
            onClick={() => setPage(page + 1)}
          >
            Дальше →
          </button>
        </nav>
      )}
    </>
  );
}

function moscow(daysAgo = 0) {
  return new Date(Date.now() + 3 * 3600000 - daysAgo * 86400000)
    .toISOString()
    .slice(0, 10);
}
function download(r: Report) {
  const rub = (v: number | null) =>
    v === null ? "" : (v / 100).toFixed(2).replace(".", ",");
  const data = [
    ["Период с", r.from],
    ["По", r.to],
    ["Выручка, ₽", rub(r.revenue_kopecks)],
    ["Себестоимость, ₽", rub(r.cost_kopecks)],
    ["Без себестоимости, шт.", r.unknown_cost_units],
    ["Валовая прибыль, ₽", rub(r.gross_profit_kopecks)],
    ["Закупки, ₽", rub(r.purchases_kopecks)],
    ["Продано, шт.", r.units_sold],
    ["Средний чек, ₽", rub(r.average_order_kopecks)],
    [],
    ["Дата (МСК)", "Завершённые заказы", "Выручка, ₽"],
    ...r.daily.map((d) => [d.date, d.completed, rub(d.revenue_kopecks)]),
  ];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob(["\uFEFF" + data.map((row) => row.join(";")).join("\r\n")], {
      type: "text/csv;charset=utf-8",
    }),
  );
  link.download = "PortaSound-" + r.from + "_" + r.to + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export function Analytics(props: Props) {
  const [from, start] = useState(() => moscow(29));
  const [to, end] = useState(() => moscow());
  const valid =
    from &&
    to &&
    from <= to &&
    Date.parse(to) - Date.parse(from) < 366 * 86400000;
  const report = useData<Report>(
    props,
    valid ? "analytics?from=" + from + "&to=" + to : "",
    String(props.refresh),
  );
  const r = report.data;
  const max = Math.max(1, ...(r?.daily.map((d) => d.revenue_kopecks) ?? []));
  return (
    <>
      <div className={f.period}>
        <label className={s.field}>
          С
          <input
            type="date"
            value={from}
            onChange={(e) => start(e.target.value)}
          />
        </label>
        <label className={s.field}>
          По включительно
          <input type="date" value={to} onChange={(e) => end(e.target.value)} />
        </label>
        <div className={s.statuses}>
          {[7, 30, 90].map((days) => (
            <button
              key={days}
              aria-pressed={from === moscow(days - 1) && to === moscow()}
              onClick={() => {
                start(moscow(days - 1));
                end(moscow());
              }}
            >
              {days} дней
            </button>
          ))}
        </div>
        {r && (
          <button className={s.link} onClick={() => download(r)}>
            Скачать CSV ↓
          </button>
        )}
      </div>
      {!valid ? (
        <p role="alert" className={s.error}>
          Укажите даты по порядку в пределах 366 дней.
        </p>
      ) : report.error ? (
        <p role="alert" className={s.error}>
          {report.error}
        </p>
      ) : !r ? (
        <p role="status">Собираем отчёт…</p>
      ) : (
        <>
          <div className={s.stats}>
            <div>
              <h2>Выручка за период</h2>
              <strong>{price(r.revenue_kopecks)}</strong>
              <p>
                Завершено заказов — {r.completed} · Продано {r.units_sold} шт.
              </p>
              {r.completed > 0 && (
                <>
                  <div className={f.chart} aria-hidden="true">
                    {r.daily.map((d) => (
                      <div
                        key={d.date}
                        style={{
                          height: d.revenue_kopecks
                            ? Math.max(2, (d.revenue_kopecks / max) * 100) + "%"
                            : "1px",
                        }}
                        title={
                          calendar(d.date) + " · " + price(d.revenue_kopecks)
                        }
                      />
                    ))}
                  </div>
                  <div className={f.axis}>
                    <span>{calendar(r.from)}</span>
                    <span>{calendar(r.to)}</span>
                  </div>
                </>
              )}
              <details className={f.days}>
                <summary>Продажи по дням · МСК</summary>
                {r.daily.map((d) => (
                  <div key={d.date}>
                    <span>{calendar(d.date)}</span>
                    <span>{d.completed} зак.</span>
                    <b>{price(d.revenue_kopecks)}</b>
                  </div>
                ))}
              </details>
            </div>
            <div className={f.profit}>
              <h2>Валовая прибыль</h2>
              <strong>
                {r.gross_profit_kopecks === null
                  ? "—"
                  : price(r.gross_profit_kopecks)}
              </strong>
              {r.unknown_cost_units > 0 ? (
                <p>
                  Нет себестоимости для {r.unknown_cost_units} шт. Прибыль за
                  период не рассчитана.
                </p>
              ) : (
                <p className={s.muted}>
                  Выручка за вычетом себестоимости проданных товаров. До налогов
                  и операционных расходов.
                </p>
              )}
              <dl>
                <dt>Средний чек</dt>
                <dd>{r.completed ? price(r.average_order_kopecks) : "—"}</dd>
                <dt>Себестоимость продаж</dt>
                <dd>{r.cost_kopecks === null ? "—" : price(r.cost_kopecks)}</dd>
                <dt>Закупки за период</dt>
                <dd>{price(r.purchases_kopecks)}</dd>
              </dl>
            </div>
          </div>
          <h2 className={f.title}>Склад сейчас</h2>
          <p>
            В наличии {r.stock_units} шт. · Известная себестоимость{" "}
            {price(r.known_stock_cost_kopecks)}
          </p>
          {r.unknown_stock_units > 0 && (
            <small>
              Ещё {r.unknown_stock_units} шт. без закупочной цены в эту сумму не
              входят.
            </small>
          )}
          <h2 className={f.title}>Лидеры продаж по выручке</h2>
          {!r.top.length && (
            <p className={s.empty}>За этот период нет завершённых продаж.</p>
          )}
          {r.top.map((row) => (
            <div className={f.lot} key={row.sku}>
              <div>
                {row.name}
                <small>{row.sku}</small>
              </div>
              <div>Продано {row.units_sold} шт.</div>
              <div>Осталось {row.stock} шт.</div>
              <b>{price(row.revenue_kopecks)}</b>
            </div>
          ))}
        </>
      )}
    </>
  );
}
