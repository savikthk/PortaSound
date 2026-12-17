const errors: Record<string, string> = {
  unauthorized: "Сеанс завершён. Войдите снова.",
  disabled: "Подключение недоступно. Проверьте SSH-туннель.",
  invalid_period: "Проверьте даты. Период должен быть не длиннее 366 дней.",
  invalid_purchase: "Проверьте цену, курс, количество и расходы на партию.",
  rate_unavailable:
    "Не удалось получить курс ЦБ. Повторите запрос или укажите свой курс.",
  rate_changed: "Курс ЦБ изменился. Обновите курс и проверьте итог.",
  invalid_transition: "Нельзя сменить статус. Обновите список заказов.",
  forbidden: "Для этого действия недостаточно прав.",
  rate_limit: "Слишком много попыток. Подождите минуту и попробуйте снова.",
  invalid_product: "Проверьте поля модели, артикулы и совместимость.",
  product_conflict:
    "Модель изменилась или артикул уже занят. Проверьте данные и заново откройте товар.",
  product_not_found: "Модель не найдена. Обновите список товаров.",
  invalid_photo: "Проверьте формат и размеры изображения. Подойдут JPEG и PNG.",
  photo_too_large:
    "Проверьте размер фото. Лимиты — 5 МБ, 16 Мп и 8192 пикселя по каждой стороне.",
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

export class RequestError extends Error {
  get endsSession() {
    return ["unauthorized", "forbidden", "disabled"].includes(this.code);
  }

  constructor(
    public code: string,
    public uncertain = false,
  ) {
    super(
      errors[code] ?? "Сервер не смог обработать запрос. Повторите попытку.",
    );
  }
}

export async function request(
  token: string,
  path: string,
  signal: AbortSignal,
  body?: object,
  key?: string,
  revision?: number,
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
        ...(token && { Authorization: "Bearer " + token }),
        ...(body && {
          "Content-Type": body instanceof File ? body.type : "application/json",
        }),
        ...(revision !== undefined && { "If-Match": '"' + revision + '"' }),
        ...(key && { "Idempotency-Key": key }),
      },
      body: body instanceof File ? body : body && JSON.stringify(body),
    });
    if (response.status === 429) throw new RequestError("rate_limit");
    if (response.status === 403) throw new RequestError("forbidden");
    if (response.status === 404 && path === "session")
      throw new RequestError("disabled");
    if (response.status === 401) throw new RequestError("unauthorized");
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const code =
        response.status === 404 && !result?.error ? "disabled" : result?.error;
      throw new RequestError(code || "unavailable", response.status >= 500);
    }
    if (!result) throw new RequestError("offline", true);
    if (token && !signal.aborted)
      window.dispatchEvent(new Event("admin-response"));
    return result;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError("offline", true);
  }
}

export const price = (amount: number) =>
  (amount / 100).toLocaleString("ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: amount % 100 ? 2 : 0,
  });
export const date = (value: string) =>
  new Date(value).toLocaleString("ru-RU", {
    dateStyle: "medium",
    timeStyle: "short",
  });
