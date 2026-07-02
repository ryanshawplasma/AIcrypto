import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "./lib/theme";
import App from "./App";
import { TradingPage } from "./pages/TradingPage";
import { FeaturesPage } from "./pages/FeaturesPage";
import { ApiKeysPage } from "./pages/ApiKeysPage";
import { LiquidityPage } from "./pages/LiquidityPage";
import { AetherLedgerPage as MetaversePage } from "./pages/AetherLedgerPage";
import { OmniversePage } from "./pages/OmniversePage";
import { USDViewerPage } from "./pages/USDViewerPage";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <Routes>
          <Route path="/" element={<App />} />
          <Route path="/trade" element={<TradingPage />} />
          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/api-keys" element={<ApiKeysPage />} />
          <Route path="/liquidity" element={<LiquidityPage />} />
          <Route path="/metaverse" element={<MetaversePage />} />
          <Route path="/omniverse" element={<OmniversePage />} />
          <Route path="/usd-viewer" element={<USDViewerPage />} />
        </Routes>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>
);
