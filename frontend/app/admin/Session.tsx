import { useState, useEffect, useRef, type FormEvent } from "react";
import s from "./admin.module.css";
import { request, RequestError } from "./client";

export const roles = {
  viewer: "Просмотр",
  owner: "Владелец",
  manager: "Менеджер",
} as const;

type Account = { name: string; role: keyof typeof roles };
export type Session = Account & { token: string };

export function SignIn({
  onLogin,
  notice,
}: {
  onLogin: (session: Session) => void;
  notice: string;
}) {
  const [account, setAccount] = useState<Account>();
  const [error, setError] = useState("");
  const [outside, setOutside] = useState(false);
  const [pending, setPending] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    request("", "session", abort.signal)
      .then((user: Account) => {
        if (!abort.signal.aborted) setAccount(user);
      })
      .catch((failure: RequestError) => {
        if (abort.signal.aborted) return;
        if (failure.code === "disabled") setOutside(true);
        else setError(failure.message);
      });
    return () => abort.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const abort = controller.current;
    if (!account || !abort || pending) return;
    const input = event.currentTarget.elements.namedItem(
      "code",
    ) as HTMLInputElement;
    const code = input.value;
    input.value = "";
    setPending(true);
    setError("");
    try {
      const session: Session = await request("", "session", abort.signal, {
        code,
      });
      if (!abort.signal.aborted) onLogin(session);
    } catch (failure) {
      if (abort.signal.aborted) return;
      setPending(false);
      setError(
        failure instanceof RequestError && failure.code === "unauthorized"
          ? "Код неверный или уже использован. Введите новый код из приложения."
          : (failure as Error).message,
      );
      input.focus();
    }
  }

  return (
    <section className={s.login}>
      <div className={s.album} aria-hidden="true" />
      <div className={s.signIn}>
        <h1>Кабинет продавца</h1>
        {account ? (
          <form method="post" onSubmit={submit}>
            <p className={s.account}>
              {account.name} · {roles[account.role]}
            </p>
            <label className={s.field}>
              Код из приложения
              <input
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="000000"
                required
                readOnly={pending}
                aria-describedby="privacy"
              />
            </label>
            <p id="privacy" className={s.muted}>
              Введите шесть цифр из приложения аутентификации. При обновлении
              страницы понадобится новый код.
            </p>
            <button className={s.primary} type="submit" disabled={pending}>
              {pending ? "Проверка…" : "Войти"}
            </button>
          </form>
        ) : outside ? (
          <>
            <h2>Подключитесь через SSH</h2>
            <p>
              Владелец запускает <code>make admin-setup</code> один раз, затем{" "}
              <code>make admin</code> для входа. Инструкция для сотрудников
              находится в <code>docs/admin.md</code>. Пока туннель открыт,
              перейдите по адресу
            </p>
            <code>http://127.0.0.1:3100/admin</code>
            <p className={s.muted}>
              Закрытый SSH-ключ остаётся на устройстве. В браузере нужен только
              одноразовый код.
            </p>
          </>
        ) : !error ? (
          <p role="status">Проверяем подключение…</p>
        ) : (
          <button
            type="button"
            className={s.link}
            onClick={() => location.reload()}
          >
            Повторить подключение
          </button>
        )}
        {(error || notice) && (
          <p className={s.error} role="alert">
            {error || notice}
          </p>
        )}
      </div>
    </section>
  );
}
