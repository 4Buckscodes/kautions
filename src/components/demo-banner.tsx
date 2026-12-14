import { demoMode } from "@/core/util/config";

export function DemoBanner() {
  if (!demoMode()) return null;
  return (
    <div className="net net-demo" role="note">
      Public demo · no real money moves · sample data only
    </div>
  );
}
