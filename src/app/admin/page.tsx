import { Suspense } from "react";
import { AdminConsoleClient } from "@/components/admin/AdminConsoleClient";

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-950 font-mono text-xs text-cyan-300">
          Loading GeoVista Admin Console...
        </div>
      }
    >
      <AdminConsoleClient />
    </Suspense>
  );
}
