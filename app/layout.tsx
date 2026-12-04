import type { Metadata } from "next";
import "./styles.css";
import { LaunchSound } from "@/components/launch-sound";

export const metadata: Metadata = {
  title: "Ain't got no cream",
  description: "Plan a group meal, collect everyone’s orders and split the bill.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en-GB"><body><LaunchSound />{children}</body></html>;
}
