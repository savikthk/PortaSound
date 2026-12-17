"use client";
import { useEffect, useRef, useState } from "react";
import { money } from "./catalog";
import s from "./Cart.module.css";

type House = { city: string; value: string };
type Rate = { name: string; kopecks: number; min?: number; max?: number };

export default function DeliveryAddress({
  active,
  single,
}: {
  active: boolean;
  single: boolean;
}) {
  const [enabled, enable] = useState(false);
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [houses, setHouses] = useState<House[]>([]);
  const [rates, setRates] = useState<Rate[]>([]);
  const [note, setNote] = useState("");
  const task = useRef<AbortController | null>(null);
  function reset() {
    task.current?.abort();
    setHouses([]);
    setRates([]);
    setNote("");
  }
  useEffect(() => {
    reset();
    if (!active) return;
    const ctrl = new AbortController();
    fetch("/api/v1/delivery", { signal: ctrl.signal })
      .then((r) => r.json())
      .then((data) => {
        if (!ctrl.signal.aborted) enable(data.enabled === true);
      })
      .catch(() => {});
    return () => {
      ctrl.abort();
      task.current?.abort();
    };
  }, [active, single]);

  async function search(house?: House) {
    reset();
    if (house) {
      const end = house.value.indexOf(house.city + ", ");
      const split =
        end >= 0 && end + house.city.length <= 100
          ? end + house.city.length
          : 0;
      setCity(split ? house.value.slice(0, split) : house.city);
      setAddress(split ? house.value.slice(split + 2) : house.value);
      if (!single) return;
    }
    const query =
      house?.value ?? [city.trim(), address.trim()].filter(Boolean).join(", ");
    if (query.length < 4 || query.length > 300) {
      setNote("Укажите город, улицу и дом.");
      return;
    }
    const ctrl = new AbortController();
    task.current = ctrl;
    setNote(house ? "Уточняем тарифы…" : "Ищем дом…");
    try {
      const r = await fetch(
        "/api/v1/delivery/" + (house ? "estimate" : "suggest"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query }),
          signal: ctrl.signal,
        },
      );
      if (!r.ok) throw Error();
      const data = await r.json();
      if (ctrl.signal.aborted) return;
      if (house) {
        setRates(data);
        setNote(
          data.length
            ? "Предварительная стоимость до двери"
            : "Тарифы пока недоступны.",
        );
      } else {
        setHouses(data);
        setNote(
          data.length
            ? single
              ? "Выберите дом для расчёта"
              : "Выберите дом"
            : "Дом не найден. Проверьте адрес или продолжите вручную.",
        );
      }
    } catch {
      if (!ctrl.signal.aborted)
        setNote("Сервис недоступен. Можно продолжить вручную.");
    }
  }
  return (
    <>
      <label>
        Город
        <input
          name="city"
          autoComplete="address-level2"
          maxLength={100}
          required
          value={city}
          onChange={(e) => {
            reset();
            setCity(e.target.value);
          }}
        />
      </label>
      <label>
        Адрес
        <input
          name="address"
          autoComplete="address-line1"
          placeholder="Улица и дом"
          maxLength={300}
          required
          value={address}
          onChange={(e) => {
            reset();
            setAddress(e.target.value);
          }}
        />
      </label>
      {enabled && (
        <div className={s.lookup}>
          <button type="button" onClick={() => search()}>
            Найти дом
          </button>
          <small>
            Поиск через DaData по городу, улице и дому. Можно пропустить.
          </small>
          <div role="status">{note}</div>
          {houses.map((h) => (
            <button type="button" key={h.value} onClick={() => search(h)}>
              {h.value}
            </button>
          ))}
          {rates.map((r) => (
            <div key={r.name} className={s.row}>
              <span>
                {r.name}
                {r.min && r.max ? " · " + r.min + "–" + r.max + " дн." : ""}
              </span>
              <strong>{money(r.kopecks)}</strong>
            </div>
          ))}
        </div>
      )}
      <label>
        Квартира, подъезд, этаж
        <input
          name="details"
          autoComplete="address-line2"
          maxLength={90}
          placeholder="Если нужно"
        />
      </label>
    </>
  );
}
