import "../fonts.css";
import type { Metadata } from "next";
import { storeName } from "../../brand";

export const metadata: Metadata = {
  title: `${storeName} · Кабинет продавца`,
  robots: { index: false, follow: false },
};

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
