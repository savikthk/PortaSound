"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import s from "./admin.module.css";
import { storeName } from "../../brand";

const sections = {
  orders: "Заказы",
  stock: "Остатки",
  history: "История",
} as const;
const statuses = {
  new: "Новые",
  completed: "Завершённые",
  cancelled: "Отменённые",
} as const;
const limit = 20;
type Section = keyof typeof sections;
type Status = keyof typeof statuses;
type Order = {
  id: string;
  status: Status;
  created_at: string;
  name: string;
  phone: string;
  total_kopecks: number;
  items: {
    sku: string;
    product_name: string;
    variant_label: string;
    quantity: number;
    unit_price_kopecks: number;
  }[];
};
type Stock = {
  sku: string;
  brand: string;
  model: string;
  label: string;
  price_kopecks: number;
  stock: number;
  active: boolean;
};
type Change = {
  sku: string;
  created_at: string;
  delta: number;
  stock: number;
  reason: string;
};
type Action =
  | { kind: "completed" | "cancelled"; order: Order }
  | { kind: "adjust"; item: Stock };
type Query = { section: Section; status: Status; page: number };
type Results = { items: Order[] | Stock[] | Change[]; has_more: boolean };
const initialQuery: Query = { section: "orders", status: "new", page: 0 };
const errors: Record<string, string> = {
  unauthorized: "Ключ не принят. Проверьте его и войдите снова.",
  disabled:
    "Кабинет недоступен. Проверьте, настроен ли ключ продавца на сервере.",
  order_closed: "Заказ уже закрыт. Обновите список заказов.",
  order_not_found: "Заказ не найден. Обновите список заказов.",
  sku_not_found: "Артикул не найден. Обновите остатки.",
  stock_conflict:
    "Изменение выходит за допустимые пределы. Обновите остатки и проверьте количество.",
  invalid_adjustment: "Проверьте количество и причину корректировки.",
  idempotency_key_reused:
    "Этот запрос уже использован для другой операции. Проверьте историю.",
  invalid_order: "Не удалось изменить заказ. Проверьте его статус.",
  invalid_filter: "Не удалось применить фильтр. Выберите другой раздел.",
  invalid_json: "Сервер не принял формат данных.",
  offline: "Нет ответа от сервера. Проверьте подключение и повторите запрос.",
};

class RequestError extends Error {
  constructor(
    public code: string,
    public uncertain = false,
  ) {
    super(
      errors[code] ?? "Сервер не смог обработать запрос. Повторите попытку.",
    );
  }
}

async function request(
  token: string,
  path: string,
  signal: AbortSignal,
  body?: object,
  key?: string,
) {
  try {
    const response = await fetch("/api/v1/admin/" + path, {
      method: body ? "POST" : "GET",
      mode: "same-origin",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      headers: {
        Authorization: "Bearer " + token,
        ...(body && { "Content-Type": "application/json" }),
        ...(key && { "Idempotency-Key": key }),
      },
      body: body && JSON.stringify(body),
    });
    if (response.status === 401) throw new RequestError("unauthorized");
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const code =
        response.status === 404 && !result?.error ? "disabled" : result?.error;
      throw new RequestError(code || "unavailable", response.status >= 500);
    }
    if (!result || (!body && !Array.isArray(result.items)))
      throw new RequestError("offline", true);
    return result;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError("offline", true);
  }
}

const price = (amount: number) =>
  (amount / 100).toLocaleString("ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: 0,
  });
const date = (value: string) =>
  new Date(value).toLocaleString("ru-RU", {
    dateStyle: "medium",
    timeStyle: "short",
  });
const orderNumber = (id: string) => "№ " + id.slice(0, 8).toUpperCase();

export default function Admin() {
  const [token, setToken] = useState("");
  const [signedIn, setSignedIn] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState<Action | null>(null);
  const loginInput = useRef<HTMLInputElement>(null);

  const logout = useCallback((message = "") => {
    setToken("");
    setSignedIn(false);
    setResults(null);
    setQuery(initialQuery);
    setAction(null);
    setNotice("");
    setError(message);
    if (loginInput.current) loginInput.current.value = "";
  }, []);

  useEffect(() => {
    const clear = () => logout();
    window.addEventListener("pagehide", clear);
    return () => {
      window.removeEventListener("pagehide", clear);
    };
  }, [logout]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(limit * query.page),
    });
    if (query.section === "orders") params.set("status", query.status);
    const route =
      query.section === "history" ? "stock/adjustments" : query.section;
    request(token, route + "?" + params, controller.signal)
      .then((data: Results) => {
        if (controller.signal.aborted) return;
        if (!data.items.length && query.page > 0) {
          setQuery({ ...query, page: query.page - 1 });
          return;
        }
        setSignedIn(true);
        setResults(data);
      })
      .catch((failure: RequestError) => {
        if (controller.signal.aborted) return;
        if (failure.code === "unauthorized" || failure.code === "disabled")
          logout(failure.message);
        else {
          setError(failure.message);
          if (loginInput.current) setToken("");
        }
      });
    return () => controller.abort();
  }, [token, query, logout]);

  function signIn(event: FormEvent) {
    event.preventDefault();
    const input = loginInput.current;
    if (!input || token) return;
    const value = input.value.trim();
    input.value = "";
    if (
      !/^[\w.~+\/-]+={0,2}$/.test(value) ||
      value.length < 32 ||
      value.length > 512
    ) {
      setError("Проверьте ключ продавца. Введите его целиком без пробелов.");
      input.focus();
      return;
    }
    setError("");
    setToken(value);
  }

  function open(next: Partial<Query> = {}, message = "") {
    setNotice(message);
    setError("");
    setResults(null);
    setQuery({ ...query, ...next });
  }

  return (
    <main className={s.shell}>
      <header className={s.head}>
        <a className={s.brand} href="/" aria-label={`${storeName}, в магазин`}>
          {storeName}
        </a>
        {signedIn ? (
          <button type="button" className={s.link} onClick={() => logout()}>
            Выйти
          </button>
        ) : (
          <a className={s.link} href="/">
            ← В магазин
          </a>
        )}
      </header>

      {!signedIn ? (
        <form
          className={s.login}
          method="post"
          autoComplete="off"
          onSubmit={signIn}
        >
          <h1>Кабинет продавца</h1>
          <label className={s.field}>
            Ключ доступа
            <input
              ref={loginInput}
              type="password"
              autoComplete="off"
              required
              spellCheck={false}
              autoCapitalize="off"
              readOnly={!!token}
              aria-describedby="privacy"
            />
          </label>
          <p id="privacy" className={s.muted}>
            После обновления страницы потребуется войти снова.
          </p>
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          <button className={s.primary} type="submit" disabled={!!token}>
            {token ? "Проверка…" : "Войти"}
          </button>
        </form>
      ) : (
        <>
          <div className={s.toolbar}>
            <nav aria-label="Кабинет продавца">
              {(Object.keys(sections) as Section[]).map((section) => (
                <button
                  key={section}
                  type="button"
                  aria-current={section === query.section ? "page" : undefined}
                  onClick={() => open({ section, page: 0 })}
                >
                  {sections[section]}
                </button>
              ))}
            </nav>
            <button type="button" className={s.link} onClick={() => open()}>
              Обновить
            </button>
          </div>
          <h1 className={s.sr}>{sections[query.section]}</h1>
          {query.section === "orders" && (
            <div className={s.statuses} role="group" aria-label="Статус заказа">
              {(Object.keys(statuses) as Status[]).map((status) => (
                <button
                  key={status}
                  type="button"
                  aria-pressed={status === query.status}
                  onClick={() => open({ status, page: 0 })}
                >
                  {statuses[status]}
                </button>
              ))}
            </div>
          )}
          {query.section === "history" && (
            <p className={s.muted}>
              Ручные корректировки склада. Сначала показаны последние операции.
            </p>
          )}
          {notice && (
            <p className={s.success} role="status">
              {notice}
            </p>
          )}
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          {!results && !error && (
            <p className={s.empty} role="status">
              Загрузка…
            </p>
          )}
          {results &&
            (results.items.length === 0 ? (
              <p className={s.empty} role="status">
                {query.section === "orders"
                  ? "Нет заказов с этим статусом."
                  : query.section === "stock"
                    ? "На складе пока нет товаров."
                    : "Корректировок пока нет."}
              </p>
            ) : query.section === "orders" ? (
              <Orders orders={results.items as Order[]} onAction={setAction} />
            ) : query.section === "stock" ? (
              <Inventory
                items={results.items as Stock[]}
                onAction={setAction}
              />
            ) : (
              <History changes={results.items as Change[]} />
            ))}
          {results && (results.has_more || query.page > 0) && (
            <nav aria-label="Страницы" className={s.pagination}>
              <button
                type="button"
                disabled={!query.page}
                onClick={() => open({ page: query.page - 1 })}
              >
                ← Назад
              </button>
              <span>Страница {query.page + 1}</span>
              <button
                type="button"
                disabled={!results.has_more}
                onClick={() => open({ page: query.page + 1 })}
              >
                Дальше →
              </button>
            </nav>
          )}
          {action && (
            <Operation
              token={token}
              action={action}
              logout={logout}
              close={(message) => {
                setAction(null);
                if (message) open({}, message);
              }}
            />
          )}
        </>
      )}
    </main>
  );
}

type OnAction = { onAction: (action: Action) => void };

function Orders({ orders, onAction }: OnAction & { orders: Order[] }) {
  return (
    <div>
      {orders.map((order) => (
        <article className={s.order} key={order.id}>
          <div className={s.customer}>
            <h2 title={order.id}>{orderNumber(order.id)}</h2>
            <time className={s.muted} dateTime={order.created_at}>
              {date(order.created_at)}
            </time>
            <strong>{order.name}</strong>
            <a className={s.link} href={"tel:" + order.phone}>
              {order.phone}
            </a>
          </div>
          <ul className={s.lines}>
            {order.items.map((item) => (
              <li key={item.sku}>
                <span>
                  <strong>{item.product_name}</strong> · {item.variant_label}
                  <small>{item.sku}</small>
                </span>
                <span>
                  {item.quantity} × {price(item.unit_price_kopecks)}
                </span>
              </li>
            ))}
          </ul>
          <div className={s.summary}>
            <strong>{price(order.total_kopecks)}</strong>
            {order.status === "new" && (
              <div className={s.actions}>
                <button
                  type="button"
                  className={s.primary}
                  onClick={() => onAction({ kind: "completed", order })}
                >
                  Завершить
                </button>
                <button
                  type="button"
                  className={s.link}
                  onClick={() => onAction({ kind: "cancelled", order })}
                >
                  Отменить заказ
                </button>
              </div>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

function Inventory({ items, onAction }: OnAction & { items: Stock[] }) {
  return (
    <table className={s.table}>
      <thead>
        <tr>
          <th>Товар</th>
          <th>Артикул</th>
          <th>Цена</th>
          <th>Доступно</th>
          <th aria-label="Действия" />
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.sku}>
            <td>
              <strong>
                {item.brand} {item.model}
              </strong>
              <small>
                {item.label}
                {!item.active && " · Скрыт с витрины"}
              </small>
            </td>
            <td data-field="Артикул">{item.sku}</td>
            <td data-field="Цена">{price(item.price_kopecks)}</td>
            <td data-field="Доступно">
              <strong>{item.stock} шт.</strong>
            </td>
            <td>
              <button
                type="button"
                className={s.link}
                aria-label={"Изменить остаток " + item.sku}
                onClick={() => onAction({ kind: "adjust", item })}
              >
                Изменить
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function History({ changes }: { changes: Change[] }) {
  return (
    <table className={s.table}>
      <thead>
        <tr>
          <th>Дата и время</th>
          <th>Артикул</th>
          <th>Изменение</th>
          <th>После операции</th>
          <th>Причина</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((change, i) => (
          <tr key={change.created_at + change.sku + i}>
            <td>
              <time dateTime={change.created_at}>
                {date(change.created_at)}
              </time>
            </td>
            <td data-field="Артикул">{change.sku}</td>
            <td data-field="Изменение">
              <strong>
                {change.delta > 0 && "+"}
                {change.delta} шт.
              </strong>
            </td>
            <td data-field="После операции">{change.stock} шт.</td>
            <td data-field="Причина">{change.reason}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type DialogProps = {
  token: string;
  action: Action;
  close: (message?: string) => void;
  logout: (message: string) => void;
};

function Operation({ token, action, close, logout }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const retryKey = useRef<string | null>(null);
  const [direction, setDirection] = useState(1);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const adjustment = action.kind === "adjust";
  const delta = Number(amount) * direction;
  const valid =
    !adjustment ||
    (/^\d+$/.test(amount) &&
      Math.abs(delta) > 0 &&
      Math.abs(delta) <= 1_000_000 &&
      action.item.stock + delta >= 0 &&
      reason.trim().length > 0);
  const title = adjustment
    ? "Изменить остаток"
    : action.kind === "completed"
      ? "Завершить заказ?"
      : "Отменить заказ?";

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => {
      controller.current?.abort();
      node.close();
    };
  }, []);

  function dismiss() {
    if (!pending)
      close(
        uncertain
          ? "Ответ не получен. Перед новой операцией проверьте данные."
          : undefined,
      );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !valid || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setError("");
    setPending(true);
    try {
      if (action.kind === "adjust") {
        const sku = action.item.sku;
        retryKey.current ??= crypto.randomUUID();
        const result: Change = await request(
          token,
          "stock",
          abort.signal,
          { sku, delta, reason: reason.trim() },
          retryKey.current,
        );
        if (!abort.signal.aborted)
          close(sku + " · Остаток после операции — " + result.stock + " шт.");
      } else {
        const order = action.order;
        await request(
          token,
          "orders/" + encodeURIComponent(order.id),
          abort.signal,
          { status: action.kind },
        );
        if (!abort.signal.aborted)
          close(
            "Заказ " +
              orderNumber(order.id) +
              (action.kind === "completed"
                ? " завершён."
                : " отменён. Товары возвращены на склад."),
          );
      }
    } catch (caught) {
      if (abort.signal.aborted) return;
      const failure =
        caught instanceof RequestError
          ? caught
          : new RequestError("unavailable");
      if (failure.code === "unauthorized" || failure.code === "disabled") {
        logout(failure.message);
        return;
      }
      // A retry after lost acknowledgement must use the exact same body and key.
      if (!failure.uncertain) retryKey.current = null;
      setUncertain(failure.uncertain);
      setError(
        failure.uncertain
          ? "Не удалось подтвердить результат. Повторите этот же запрос или проверьте данные перед новой операцией."
          : failure.message,
      );
    } finally {
      if (!abort.signal.aborted) setPending(false);
      controller.current = null;
    }
  }

  return (
    <dialog
      ref={dialog}
      className={s.dialog}
      aria-labelledby="operation-title"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <form method="post" autoComplete="off" onSubmit={submit}>
        <h2 id="operation-title">{title}</h2>
        {adjustment ? (
          <>
            <p>
              {action.item.brand} {action.item.model} · {action.item.label}
              <small>{action.item.sku}</small>
            </p>
            <div className={s.statuses} role="group" aria-label="Операция">
              {[1, -1].map((value) => (
                <button
                  key={value}
                  type="button"
                  disabled={pending || uncertain}
                  aria-pressed={direction === value}
                  onClick={() => setDirection(value)}
                >
                  {value === 1 ? "Поступление" : "Списание"}
                </button>
              ))}
            </div>
            <label className={s.field}>
              Количество, шт.
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]+"
                required
                maxLength={7}
                readOnly={pending || uncertain}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <p className={s.muted} aria-live="polite">
              {amount &&
              (!/^\d+$/.test(amount) || !delta || Math.abs(delta) > 1_000_000)
                ? "Введите целое число от 1 до 1 000 000."
                : action.item.stock + delta < 0
                  ? "Можно списать не больше " + action.item.stock + " шт."
                  : "Сейчас " +
                    action.item.stock +
                    " шт." +
                    (amount
                      ? " → " + (action.item.stock + delta) + " шт."
                      : "")}
            </p>
            <label className={s.field}>
              Причина
              <input
                required
                maxLength={200}
                value={reason}
                readOnly={pending || uncertain}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Например, инвентаризация"
              />
            </label>
            <p className={s.muted}>
              Причина останется в истории. Не указывайте данные покупателей.
            </p>
          </>
        ) : (
          <>
            <p>
              Заказ {orderNumber(action.order.id)} ·{" "}
              {price(action.order.total_kopecks)}
            </p>
            <p>
              {action.kind === "completed"
                ? "Товары останутся списанными. Вернуть заказ в новые будет нельзя."
                : "Товары вернутся в продажу. Восстановить заказ будет нельзя."}
            </p>
          </>
        )}
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <div className={s.actions}>
          <button
            type="button"
            className={s.link}
            disabled={pending}
            onClick={dismiss}
          >
            Назад
          </button>
          <button
            type="submit"
            className={action.kind === "cancelled" ? s.danger : s.primary}
            disabled={pending || !valid}
          >
            {pending
              ? "Сохранение…"
              : uncertain
                ? "Повторить запрос"
                : adjustment
                  ? "Сохранить"
                  : action.kind === "completed"
                    ? "Завершить"
                    : "Отменить заказ"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
