import { describe, expect, it } from "vitest";
import { resolveBucket } from "../src/core/evidence/object-store";

describe("preview isolation", () => {
  it("refuses the production bucket on a preview deployment", () => {
    expect(() => resolveBucket({ VERCEL_ENV: "preview", S3_BUCKET: "kautions-evidence" })).toThrow(/production evidence bucket/);
    expect(() => resolveBucket({ VERCEL_ENV: "preview" })).toThrow(/production evidence bucket/);
  });
  it("allows a separate preview bucket", () => {
    expect(resolveBucket({ VERCEL_ENV: "preview", S3_BUCKET: "kautions-evidence-preview" })).toBe("kautions-evidence-preview");
  });
  it("keeps production and local behaviour unchanged", () => {
    expect(resolveBucket({ VERCEL_ENV: "production", S3_BUCKET: "kautions-evidence" })).toBe("kautions-evidence");
    expect(resolveBucket({})).toBe("kautions-evidence");
  });
});
