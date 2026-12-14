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

// Re-exported so api/render-parcel.ts builds the parcel with the exact same
// grouping the client uses. Imported from this bundle (not src/) because
// src/ uses extensionless imports that Node ESM on Vercel can't resolve.
export { groupRowsIntoParcels } from './services/parcelGrouping';
export { bookmarkPatchScript } from './services/bookmarkSsr';

export function renderParcelApp(parcel: Parcel): string {
  return renderToString(
    <React.StrictMode>
      <App initialParcel={parcel} />
    </React.StrictMode>,
  );
}
