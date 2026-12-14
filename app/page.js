import Board from "./board";
import { loadTenders } from "../lib/data";

export const revalidate = 60;

export default async function Page() {
  const { tenders, updated, live } = await loadTenders();
  return <Board tenders={tenders} updated={updated} live={live} />;
}
