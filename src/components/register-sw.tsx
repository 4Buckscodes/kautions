"use client";
import { useEffect } from "react";

const publicAsset = (value: string) => {
  const u = new URL(value, location.origin);
  if (u.origin !== location.origin || u.searchParams.has("t") || u.searchParams.has("k") || u.searchParams.has("_rsc")) return false;
  return u.pathname === "/offline.html" || u.pathname === "/icon.svg" || /^\/fonts\/geist-(?:mono-)?latin(?:-ext)?-wght-normal\.woff2$/.test(u.pathname) || (u.pathname.startsWith("/_next/static/media/") && /\.woff2$/.test(u.pathname));
};

export function RegisterServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const prime = () => {
      const urls = new Set(["/offline.html", "/icon.svg", "/fonts/geist-latin-wght-normal.woff2", "/fonts/geist-mono-latin-wght-normal.woff2", ...performance.getEntriesByType("resource").map((e) => e.name).filter(publicAsset)]);
      if (navigator.serviceWorker.controller) {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => { document.documentElement.dataset.kautionsShellReady = "true"; channel.port1.close(); };
        navigator.serviceWorker.controller.postMessage({ type: "kautions-prime-fonts", urls: [...urls] }, [channel.port2]);
      }
    };
    navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(prime).catch(() => undefined);
    document.fonts.ready.then(prime);
    navigator.serviceWorker.addEventListener("controllerchange", prime);
    return () => navigator.serviceWorker.removeEventListener("controllerchange", prime);
  }, []);
  return null;
}
