// ---------------------------------------------------------------------------
// lots.ts
// The city's list of tax lots (PLUTO, NYC Open Data), asked from the browser:
// it doesn't depend on our server or on DOB NOW. It tells a real lot with no
// permits from a BBL that doesn't exist (story 35), and gives the address.
// ---------------------------------------------------------------------------

import { formatStreetAddress } from '../utils/formatters';

const PLUTO_URL = 'https://data.cityofnewyork.us/resource/64uk-42ks.json';
const TIMEOUT_MS = 5_000;

export interface Lot {
  /** "880 Beck St". Some lots have none (a park, a rail yard). */
  address: string | null;
  center: [number, number] | null; // [lng, lat]
}

/** The lot, or null if the city has none with that BBL. Throws on failure. */
export async function fetchLot(bbl: string): Promise<Lot | null> {
  const url = `${PLUTO_URL}?$select=address,latitude,longitude&bbl=${encodeURIComponent(bbl)}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`PLUTO ${res.status}`);
    const row = ((await res.json()) as Array<{ address?: string; latitude?: string; longitude?: string }>)[0];
    if (!row) return null;
    const lng = Number(row.longitude);
    const lat = Number(row.latitude);
    return {
      address: row.address ? formatStreetAddress(row.address) : null,
      center: lng && lat ? [lng, lat] : null,
    };
  } finally {
    clearTimeout(timer);
  }
}
