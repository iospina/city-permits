// ---------------------------------------------------------------------------
// main.tsx — Application entry point.
//
// /parcel/{bbl} pages arrive server-rendered (api/render-parcel.ts): #root
// already holds the open parcel sheet and window.__CP_SSR__ holds its data.
// In that case we hydrate the existing markup so nothing flashes or
// re-paints. Every other page mounts from scratch as before.
// ---------------------------------------------------------------------------

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { initAnalytics } from './services/analytics';
import { readSsrPayload, setHydrating } from './services/hydration';
import './styles/index.css';

// Initialise PostHog (no-op if key is missing)
initAnalytics();

const container = document.getElementById('root')!;
const ssr = readSsrPayload();

if (ssr && container.firstElementChild) {
  setHydrating(true);
  ReactDOM.hydrateRoot(
    container,
    <React.StrictMode>
      <App initialParcel={ssr.parcel} />
    </React.StrictMode>,
  );
} else {
  ReactDOM.createRoot(container).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
