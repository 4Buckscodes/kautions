import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
}

const read = (file: string) => fs.readFileSync(file, "utf8");

describe("self-hosted fonts", () => {
  it("uses Next's build-time font loader and no runtime Google CSS under src", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout).toContain('import { Geist, Geist_Mono } from "next/font/google"');
    expect(layout).toContain('variable: "--kautions-geist"');
    expect(layout).toContain('variable: "--kautions-geist-mono"');
    const hits: string[] = [];
    for (const f of walk("src").filter((p) => /\.(css|scss|ts|tsx|js|jsx|mjs)$/.test(p))) {
      read(f).split("\n").forEach((line, i) => {
        if (/fonts\.(googleapis|gstatic)\.com/i.test(line) || /@import\s+url\(\s*["']?\s*https?:/i.test(line)) hits.push(`${f}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it("ships the OFL-licensed offline mirror and exposes matching fallback tokens", () => {
    const mirror = read("scripts/next-font-responses.cjs");
    for (const name of ["geist", "geist-mono"]) {
      for (const subset of ["latin", "latin-ext"]) expect(fs.existsSync(path.join("public/fonts", `${name}-${subset}-wght-normal.woff2`))).toBe(true);
      expect(mirror).toContain(name);
    }
    expect(read("public/fonts/OFL-Geist.txt")).toMatch(/SIL Open Font License/);
    expect(read("public/fonts/OFL-Geist-Mono.txt")).toMatch(/SIL Open Font License/);
    expect(read("design/system/fonts.css")).toBe(read("design/canvas/ds/kautions/fonts.css"));
    for (const preview of walk("design/system/components").filter((f) => f.endsWith("preview.html"))) expect(read(preview)).not.toMatch(/fonts\.googleapis/i);
    expect(read("design/canvas/Guest.dc.html")).not.toMatch(/fonts\.googleapis/i);
    const tokens = read("design/system/tokens.css");
    expect(tokens).toContain("var(--kautions-geist, Geist)");
    expect(tokens).toContain('var(--kautions-geist-mono, "Geist Mono")');
    expect(tokens).toBe(read("src/app/kautions-tokens.css"));
  });

  it("primes first-visit hashed fonts and serves them cache-first offline", () => {
    const sw = read("public/sw.js");
    expect(sw).toContain("kautions-prime-fonts");
    expect(sw).toContain("/_next/static/media/");
    expect(sw).toMatch(/(?:caches|cache)\.match\(req\)/);
    expect(read("src/components/register-sw.tsx")).toContain("getEntriesByType(\"resource\")");
  });
});
