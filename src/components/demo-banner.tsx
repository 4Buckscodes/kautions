import { demoMode } from "@/core/util/config";

export function DemoBanner() {
  if (!demoMode()) return null;
  return (
    <div className="net" style={{ background: "#fdf0d5", color: "#92400e" }}>
      Public demo · no real money moves · sample data only
    </div>
  );
}
