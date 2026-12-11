"use client";

import { useState } from "react";
import { ArtifactBody, CopyButton, Tabs, type ViewerArtifact } from "@/components/ArtifactViewer";

export function SnapshotView({ title, kindLabel, shared, artifact }: { title: string; kindLabel: string; shared: string; artifact: ViewerArtifact }) {
  const [tab, setTab] = useState<"preview" | "code">("preview");
  return (
    <>
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex min-w-0 flex-[1_1_400px] flex-col gap-1.5">
          <span className="text-xs uppercase tracking-[0.08em] text-mint">{kindLabel}</span>
          <h1 className="font-display text-[32px] font-semibold tracking-tight">{title}</h1>
          <span className="text-[13px] text-muted">Shared {shared} · snapshot won&apos;t change if the original thread does</span>
        </div>
        <Tabs tab={tab} onChange={setTab} />
        <CopyButton text={artifact.code} />
      </div>
      <div className="flex min-h-[480px] flex-col">
        <ArtifactBody artifact={artifact} tab={tab} />
      </div>
    </>
  );
}
