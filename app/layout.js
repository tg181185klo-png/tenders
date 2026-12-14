import "./globals.css";

export const metadata = {
  title: "ტენდერები — სტადიონი, პალეტი, პლასტმასი",
  description: "საჯარო ტენდერები სახელმწიფო შესყიდვებიდან და etenders.ge-დან",
};

export default function RootLayout({ children }) {
  return (
    <html lang="ka">
      <body>{children}</body>
    </html>
  );
}
