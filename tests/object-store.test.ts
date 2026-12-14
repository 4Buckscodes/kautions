import { describe, expect, it } from "vitest";
import { objectStoreSelfTest } from "@/core/evidence/self-test";

describe("object store self-test", () => {
  it("round-trips write-once with SHA-256 verification on the configured store", async () => {
    const r = await objectStoreSelfTest();
    expect(r.store).toBe("local");
    expect(r.key).toMatch(/^_healthchecks\//);
  });
});
