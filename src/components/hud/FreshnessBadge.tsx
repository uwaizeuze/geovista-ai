"use client";

import type { DataFreshnessStatus, DataProvenance } from "@/lib/types/geo";
import { DataFreshness, ProvenanceTag } from "@/components/ui/DataFreshness";

export function FreshnessBadge({
  status,
  label,
}: {
  status: DataFreshnessStatus;
  label?: string;
}) {
  return <DataFreshness status={status} compact source={label} />;
}

export function ProvenanceBadge({ provenance }: { provenance: DataProvenance }) {
  return <ProvenanceTag provenance={provenance} />;
}
