"use client";
import { useEffect } from "react";

export function RegisterServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const prime = () => {
      const urls = performance.getEntriesByType("resource").map((e) => e.name).filter((u) => /\/_next\/static\/|\/fonts\/|\/brand\/|\/manifest\.webmanifest|\/demo\/subject-photo(?:\.jpg|-(?:480|960)\.webp)|\/icon\.svg/.test(u));
      if (location.pathname === "/" || location.pathname.startsWith("/e/")) urls.push(location.href);
      if (urls.length && navigator.serviceWorker.controller) {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => { document.documentElement.dataset.kautionsShellReady = "true"; channel.port1.close(); };
        navigator.serviceWorker.controller.postMessage({ type: "kautions-prime-fonts", urls }, [channel.port2]);
      }
    };
    navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(prime).catch(() => undefined);
    document.fonts.ready.then(prime);
    navigator.serviceWorker.addEventListener("controllerchange", prime);
    return () => navigator.serviceWorker.removeEventListener("controllerchange", prime);
  }, []);
  return null;
}
