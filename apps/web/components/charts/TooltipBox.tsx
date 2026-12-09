"use client";

import type { ReactNode } from "react";

import { TOOLTIP_CLASS } from "@/lib/chart-theme";

/** A styled HTML tooltip body shared by every chart (dark mode follows the app). */
export function TooltipBox({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={className ? `${TOOLTIP_CLASS} ${className}` : TOOLTIP_CLASS}>{children}</div>;
}
