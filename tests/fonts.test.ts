// Fonts are self-hosted (public/fonts). A runtime request to Google Fonts is a render-blocking third-party
// call, a privacy leak and a hang where Google is unreachable, so it must never come back under src/.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
}

describe("self-hosted fonts", () => {
  it("no CSS/TS under src/ references Google Fonts or imports a remote stylesheet", () => {
    const forbidden = [/fonts\.googleapis\.com/i, /fonts\.gstatic\.com/i, /@import\s+url\(\s*["']?\s*https?:/i, /next\/font\/google/];
    const hits: string[] = [];
    for (const f of walk("src").filter((p) => /\.(css|scss|ts|tsx|js|jsx|mjs)$/.test(p))) {
      fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        for (const re of forbidden) if (re.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it("every font file referenced by src/app/fonts.css exists in public/fonts, with the OFL notice", () => {
    const css = fs.readFileSync("src/app/fonts.css", "utf8");
    const urls = [...css.matchAll(/url\("(\/fonts\/[^"]+)"\)/g)].map((m) => m[1] as string);
    expect(urls.length).toBeGreaterThanOrEqual(4);
    for (const u of urls) expect(fs.existsSync(path.join("public", u)), u).toBe(true);
    expect(fs.existsSync("public/fonts/OFL-Geist.txt")).toBe(true);
    expect(fs.readFileSync("public/fonts/OFL-Geist.txt", "utf8")).toMatch(/SIL Open Font License/);
  });
});
