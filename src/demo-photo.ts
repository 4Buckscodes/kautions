// Illustrative demo photo only; tenant-provided URLs still pass the HTTPS allowlist in core.
export const DEMO_PHOTO_URL = "https://images.unsplash.com/photo-1724775255163-b0f5f5241642?auto=format&fit=crop&w=960&h=496&q=75";
export const DEMO_PHOTO_LOCAL = "/demo/subject-photo.jpg";

export function demoPhotoSource(url: string): string {
  return process.env.DEMO_MODE === "true" && url === DEMO_PHOTO_URL ? DEMO_PHOTO_LOCAL : url;
}
