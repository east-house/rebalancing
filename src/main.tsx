import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import RootApp, { preloadRoute } from "./RootApp";
import { startAnalytics } from "./app/analytics";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./index.css";

startAnalytics();

// Load the current page's code before the first render so the prerendered HTML stays on screen
// until React replaces it with the same page (no "loading" flash).
void preloadRoute(window.location.pathname).then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <RootApp />
    </StrictMode>,
  );
});
