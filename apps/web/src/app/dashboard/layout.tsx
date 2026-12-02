import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import "./dashboard.css";

export const metadata: Metadata = {
  title: "Dashboard — PilotReview",
  description:
    "Inspect automated pull request reviews, manage connected GitHub repositories, and configure per-repository review rules.",
};

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <DashboardShell>{children}</DashboardShell>;
}
