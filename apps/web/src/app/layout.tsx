import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "구매 가이드",
  description: "고르는 기준과 비교표로 정리한 구매 가이드",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
