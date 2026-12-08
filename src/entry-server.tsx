// ---------------------------------------------------------------------------
// entry-server.tsx
// Server render of the app for /parcel/{bbl}. Built separately with
// `vite build --ssr` into dist-server/ and loaded by api/render-parcel.ts.
// Renders the same tree main.tsx hydrates: App with the parcel sheet open.
// ---------------------------------------------------------------------------

import React from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';
import type { Parcel } from './types';

export function renderParcelApp(parcel: Parcel): string {
  return renderToString(
    <React.StrictMode>
      <App initialParcel={parcel} />
    </React.StrictMode>,
  );
}
