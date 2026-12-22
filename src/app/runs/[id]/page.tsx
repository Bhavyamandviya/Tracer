import { Suspense } from "react";
import { RunView } from "@/components/run/RunView";

export default function RunPage() {
  // RunView reads the run id with useParams(), which is request-time data.
  return (
    <Suspense fallback={<div className="p-10 text-sm text-faint">Loading run…</div>}>
      <RunView />
    </Suspense>
  );
}
