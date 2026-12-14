import { notFound } from "next/navigation";
import { loadPartyView } from "../party";
import { PartyShell } from "../shell";
import { Recorder } from "./recorder";
import { demoMode } from "@/core/util/config";

export const dynamic = "force-dynamic";

export default async function InspectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string; phase?: string }> }) {
  const { id } = await params;
  const { t, phase } = await searchParams;
  if (phase !== "CHECK_IN" && phase !== "CHECK_OUT") notFound();
  const { graph, token } = await loadPartyView(id, t);
  const { profile, escrow, subject } = graph;
  const opening = phase === "CHECK_IN";
  const expected = opening ? "FUNDED" : "ACTIVE_ENGAGEMENT";
  const eventName = opening ? profile.lexicon.checkin_event : profile.lexicon.checkout_event;
  const slots = opening ? profile.evidence_schema.checkin_required_slots : profile.evidence_schema.checkout_required_slots;

  return (
    <PartyShell
      kicker={`${eventName} · ${subject?.title ?? profile.lexicon.subject}`}
      title="Photograph each area, once."
      sub="Each file is fingerprinted on this phone the second you take it, so nobody can swap it later. This is what protects you if a claim is ever needed."
    >
      <Recorder
        escrowId={id}
        token={token}
        phase={phase}
        eventName={eventName}
        slots={slots}
        customFields={opening ? profile.evidence_schema.custom_fields_schema : {}}
        maxVideoSeconds={profile.evidence_schema.max_video_seconds}
        offlineEnabled={profile.feature_flags.offline_sync_enabled}
        ready={escrow.state === expected}
        currentState={escrow.state}
        sampleFill={demoMode()}
      />
    </PartyShell>
  );
}
