import type { Metadata } from "next";
import { storeName } from "../brand";
import "@fontsource-variable/manrope";
import "./base.css";
export const metadata: Metadata = {
  title: `${storeName} — проводные наушники и кабели`,
  applicationName: storeName,
  description:
    "Внутриканальные наушники, кабели и аксессуары. Соберите комплект и посмотрите, как он выглядит в 3D.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
