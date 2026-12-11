"use client";

import { useState } from "react";
import { ArtifactBody, CopyButton, Tabs, type ViewerArtifact } from "@/components/ArtifactViewer";

export function SnapshotView({ title, kindLabel, shared, artifact }: { title: string; kindLabel: string; shared: string; artifact: ViewerArtifact }) {
  const [tab, setTab] = useState<"preview" | "code">("preview");
  return (
    <>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3.5">
        <div className="flex min-w-0 flex-[1_1_100%] flex-col gap-1.5 lg:flex-[1_1_400px]">
          <span className="text-[11px] uppercase tracking-[0.08em] text-mint lg:text-xs">{kindLabel}</span>
          <h1 className="font-display text-[26px] font-semibold leading-tight tracking-tight lg:text-[32px]">{title}</h1>
          <span className="text-[13px] leading-normal text-muted">Shared {shared} · <span className="hidden lg:inline">snapshot </span>won&apos;t change if the original thread does</span>
        </div>
        <div className="flex w-full items-center gap-2 lg:w-auto lg:gap-4">
          <Tabs tab={tab} onChange={setTab} />
          <CopyButton text={artifact.code} />
        </div>
      </div>
      <div className="flex min-h-[420px] flex-1 flex-col lg:min-h-[480px] lg:flex-none">
        <ArtifactBody artifact={artifact} tab={tab} />
      </div>
    </>
  );
}
