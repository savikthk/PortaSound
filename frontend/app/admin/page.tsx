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

import { SignIn, roles, type Session } from "./Session";
import { request, RequestError, price, date } from "./client";
import { Products, Editor, type Product } from "./Products";

import { Purchases, Analytics } from "./Finance";
const orderNumber = (id: string) => "№ " + id.slice(0, 8).toUpperCase();
const sections = {
  orders: "Заказы",
  products: "Товары",
  stock: "Остатки",
  history: "История склада",
  purchases: "Закупки",
  analytics: "Аналитика",
  stats: "Статистика",
  audit: "Журнал",
} as const;
const statuses = {
  new: "Новые",
  processing: "В обработке",
  shipped: "Отправленные",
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
  delivery?: "pickup" | "courier";
  city?: string;
  address?: string;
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
  { kind: Transition; order: Order } | { kind: "adjust"; item: Stock };
type Query = { section: Section; status: Status; page: number };
type Results = {
  items: Order[] | Stock[] | Change[] | Product[] | AuditEvent[];
  has_more: boolean;
};
const initialQuery: Query = { section: "orders", status: "new", page: 0 };
export default function Admin() {
  const [session, setSession] = useState<Session | null>(null);
  const [notice, setNotice] = useState("");
  const logout = useCallback((message = "") => {
    setSession(null);
    setNotice(message);
  }, []);
  const [tunneled, setTunneled] = useState(false);
  useEffect(() => setTunneled(window.location.host === "127.0.0.1:3100"), []);

  const endSession = useCallback(
    (message = "") => {
      // Clear customer data even if the SSH tunnel has already closed.
      if (session)
        void fetch("/api/v1/admin/logout", {
          method: "POST",
          headers: { Authorization: "Bearer " + session.token },
          mode: "same-origin",
          credentials: "omit",
          redirect: "error",
          keepalive: true,
        }).catch(() => {});
      logout(message);
    },
    [session, logout],
  );

  useEffect(() => {
    if (!session) return;
    let timer: number;
    let deadline: number;
    const clear = () => endSession();
    const expired = () => endSession("Сеанс завершён. Войдите снова.");
    const refresh = () => {
      window.clearTimeout(timer);
      deadline = Date.now() + 30 * 60 * 1000;
      timer = window.setTimeout(expired, 30 * 60 * 1000);
    };
    const check = () => {
      if (Date.now() >= deadline) expired();
    };
    refresh();
    window.addEventListener("pagehide", clear);
    window.addEventListener("admin-response", refresh);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("admin-response", refresh);
      document.removeEventListener("visibilitychange", check);
    };
  }, [session, endSession]);

  const logo = (
    <>
      <img src="/icon.svg" width="32" height="32" alt="" />
      {storeName}
    </>
  );
  return (
    <main className={s.shell}>
      <header className={s.head}>
        {tunneled ? (
          <span className={s.brand}>{logo}</span>
        ) : (
          <a
            className={s.brand}
            href="/"
            aria-label={storeName + ", в магазин"}
          >
            {logo}
          </a>
        )}
        {session ? (
          <>
            <span className={s.identity}>
              {session.name} · {roles[session.role]}
            </span>
            <button
              type="button"
              className={s.link}
              onClick={() => endSession()}
            >
              Выйти
            </button>
          </>
        ) : (
          !tunneled && (
            <a className={s.link} href="/">
              ← В магазин
            </a>
          )
        )}
      </header>
      {session ? (
        <Workspace session={session} logout={logout} />
      ) : (
        <SignIn onLogin={setSession} notice={notice} />
      )}
    </main>
  );
}

function Workspace({
  session,
  logout,
}: {
  session: Session;
  logout: (message: string) => void;
}) {
  const { token, role } = session;
  const readOnly = role === "viewer";
  const [query, setQuery] = useState<Query>({
    ...initialQuery,
    section: readOnly ? "products" : "orders",
  });
  const finance =
    query.section === "purchases" || query.section === "analytics";
  const [refresh, update] = useState(0);
  const [results, setResults] = useState<Results | null>(null);
  const [sales, setSales] = useState<Sales | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState<Action | null>(null);
  const [editor, setEditor] = useState<Product | "new" | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    if (query.section === "purchases" || query.section === "analytics") return;
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(limit * query.page),
    });
    if (query.section === "orders") params.set("status", query.status);
    const route =
      query.section === "history" ? "stock/adjustments" : query.section;
    request(
      token,
      route === "stats" ? route : route + "?" + params,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        if (query.section === "stats") {
          setSales(data);
          return;
        }
        if (!Array.isArray(data.items)) throw new RequestError("offline");
        if (!data.items.length && query.page > 0) {
          setQuery({ ...query, page: query.page - 1 });
          return;
        }
        setResults(data);
      })
      .catch((failure: RequestError) => {
        if (controller.signal.aborted) return;
        if (failure.endsSession) logout(failure.message);
        else setError(failure.message);
      });
    return () => controller.abort();
  }, [token, query, logout]);

  function open(next: Partial<Query> = {}, message = "") {
    setNotice(message);
    setError("");
    setResults(null);
    setSales(null);
    setQuery({ ...query, ...next });
  }

  return (
    <>
      <div className={s.toolbar}>
        <nav aria-label="Кабинет продавца">
          {(Object.keys(sections) as Section[]).map((section) =>
            (section === "orders" && readOnly) ||
            (["audit", "purchases", "analytics"].includes(section) &&
              role !== "owner") ? null : (
              <button
                key={section}
                type="button"
                aria-current={section === query.section ? "page" : undefined}
                onClick={() => open({ section, page: 0 })}
              >
                {sections[section]}
              </button>
            ),
          )}
        </nav>
      </div>
      <div className={s.heading}>
        <h1>{sections[query.section]}</h1>
        <button
          type="button"
          className={s.link}
          onClick={() => (finance ? update((x) => x + 1) : open())}
        >
          Обновить
        </button>
        {!readOnly && query.section === "products" && (
          <button
            type="button"
            className={s.primary}
            onClick={() => setEditor("new")}
          >
            Добавить товар
          </button>
        )}
      </div>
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
          Приёмки и ручные корректировки склада. Сначала показаны последние
          операции.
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
      {query.section === "purchases" && (
        <Purchases token={token} logout={logout} refresh={refresh} />
      )}
      {query.section === "analytics" && (
        <Analytics token={token} logout={logout} refresh={refresh} />
      )}
      {!finance && !results && !sales && !error && (
        <p className={s.empty} role="status">
          Загрузка…
        </p>
      )}
      {sales && <Statistics sales={sales} />}
      {results &&
        (results.items.length === 0 ? (
          <p className={s.empty} role="status">
            {empty[query.section]}
          </p>
        ) : query.section === "orders" ? (
          <Orders orders={results.items as Order[]} onAction={setAction} />
        ) : query.section === "stock" ? (
          <Inventory
            items={results.items as Stock[]}
            readOnly={readOnly}
            onAction={setAction}
          />
        ) : query.section === "products" ? (
          <Products
            products={results.items as Product[]}
            token={token}
            edit={readOnly ? undefined : setEditor}
          />
        ) : query.section === "audit" ? (
          <Audit events={results.items as AuditEvent[]} />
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
      {editor && (
        <Editor
          token={token}
          product={editor === "new" ? undefined : editor}
          logout={logout}
          close={(message) => {
            setEditor(null);
            if (message) open({}, message);
          }}
        />
      )}
    </>
  );
}

const empty: Record<Section, string> = {
  orders: "Нет заказов с этим статусом.",
  products: "В каталоге пока нет товаров.",
  stock: "На складе пока нет товаров.",
  history: "Корректировок пока нет.",
  audit: "В журнале пока нет записей.",
  stats: "Нет данных.",
  purchases: "",
  analytics: "",
};

type Sales = Record<Status, number> & {
  units_sold: number;
  revenue_kopecks: number;
};

function Statistics({ sales }: { sales: Sales }) {
  const max = Math.max(
    1,
    ...Object.keys(statuses).map((status) => sales[status as Status]),
  );
  return (
    <div className={s.stats}>
      <div>
        <h2>Выручка за всё время</h2>
        <strong>{price(sales.revenue_kopecks)}</strong>
        <p>Продано товаров · {sales.units_sold} шт.</p>
        <p className={s.muted}>В сумме учтены только завершённые заказы.</p>
      </div>
      <div>
        <h2>Заказы по статусам</h2>
        {(Object.keys(statuses) as Status[]).map((status) => (
          <div key={status} className={s.metric}>
            <span>{statuses[status]}</span>
            <div aria-hidden="true">
              <div style={{ width: (sales[status] / max) * 100 + "%" }} />
            </div>
            <strong>{sales[status]}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

type AuditEvent = {
  actor: string;
  action: string;
  target: string;
  created_at: string;
  status: number;
};

function Audit({ events }: { events: AuditEvent[] }) {
  return (
    <table className={s.table}>
      <thead>
        <tr>
          <th>Дата и время</th>
          <th>Сотрудник</th>
          <th>Действие</th>
          <th>Код ответа</th>
          <th>Объект</th>
        </tr>
      </thead>
      <tbody>
        {events.map((event, i) => (
          <tr key={i}>
            <td>
              <time dateTime={event.created_at}>{date(event.created_at)}</time>
            </td>
            <td data-field="Сотрудник">{event.actor}</td>
            <td data-field="Действие" className={s.long}>
              {event.action}
            </td>
            <td data-field="Код ответа">{event.status || "Нет результата"}</td>
            <td data-field="Объект">{event.target || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Transition = Exclude<Status, "new">;
const nextStatus: Record<Status, Transition[]> = {
  new: ["processing", "completed", "cancelled"],
  processing: ["shipped", "completed", "cancelled"],
  shipped: ["completed"],
  completed: [],
  cancelled: [],
};
const buttons = {
  processing: "В обработку",
  shipped: "Отправлен",
  completed: "Завершить",
  cancelled: "Отменить заказ",
};
const confirmation = {
  processing: "Взять заказ в обработку?",
  shipped: "Заказ отправлен?",
  completed: "Завершить заказ?",
  cancelled: "Отменить заказ?",
};
const confirmationText = {
  processing:
    "Товары останутся в резерве. Вы сможете подтвердить отправку или отменить заказ.",
  shipped:
    "Подтвердите передачу в доставку. После отправки заказ можно только завершить.",
  completed: "Товары останутся списанными. Вернуть заказ в новые будет нельзя.",
  cancelled: "Товары вернутся в продажу. Восстановить заказ будет нельзя.",
};
const statusMessage = {
  processing: " в обработке.",
  shipped: " отправлен.",
  completed: " завершён.",
  cancelled: " отменён. Товары возвращены на склад.",
};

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
            <span className={s.muted} style={{ overflowWrap: "anywhere" }}>
              {order.delivery === "courier"
                ? "Курьер · " + order.city + ", " + order.address
                : order.delivery === "pickup"
                  ? "Самовывоз"
                  : "Получение согласовать"}
            </span>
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
            {nextStatus[order.status].length > 0 && (
              <div className={s.actions}>
                {nextStatus[order.status].map((kind, i) => (
                  <button
                    key={kind}
                    type="button"
                    className={i === 0 ? s.primary : s.link}
                    onClick={() => onAction({ kind, order })}
                  >
                    {buttons[kind]}
                  </button>
                ))}
              </div>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

function Inventory({
  items,
  onAction,
  readOnly,
}: OnAction & { items: Stock[]; readOnly: boolean }) {
  return (
    <table className={s.table}>
      <thead>
        <tr>
          <th>Товар</th>
          <th>Артикул</th>
          <th>Цена</th>
          <th>Доступно</th>
          {!readOnly && <th aria-label="Действия" />}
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
            {!readOnly && (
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
            )}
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
  const title = adjustment ? "Изменить остаток" : confirmation[action.kind];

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
          close("Заказ " + orderNumber(order.id) + statusMessage[action.kind]);
      }
    } catch (caught) {
      if (abort.signal.aborted) return;
      const failure =
        caught instanceof RequestError
          ? caught
          : new RequestError("unavailable");
      if (failure.endsSession) {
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
              Поступление вручную не учитывает себестоимость. Для новой партии
              используйте «Закупки» в кабинете владельца. Не указывайте данные
              покупателей.
            </p>
          </>
        ) : (
          <>
            <p>
              Заказ {orderNumber(action.order.id)} ·{" "}
              {price(action.order.total_kopecks)}
            </p>
            <p>{confirmationText[action.kind]}</p>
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
                  : buttons[action.kind]}
          </button>
        </div>
      </form>
    </dialog>
  );
}
