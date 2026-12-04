import { Planner } from "@/components/planner";

export default async function Page({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  const { code } = await searchParams;
  return <Planner inviteCode={typeof code === "string" ? code.toUpperCase().trim().slice(0, 10) : ""} />;
}
