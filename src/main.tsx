import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import App from "./App.tsx";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <MotionConfig reducedMotion="user">
    <App />
  </MotionConfig>
);

// Register PWA service worker on HTTP(S) origins (skip inside bundled Android WebView asset origin)
if (
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  window.location.hostname !== "appassets.androidplatform.net"
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Ignore registration failure on unsupported/non-secure origins
    });
  });
}
