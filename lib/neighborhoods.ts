// ---------------------------------------------------------------------------
// lib/neighborhoods.ts (story 39)
// The neighborhood a point is in, from the city's 2020 Neighborhood
// Tabulation Areas: the same names DOB puts on its permits. For the ones that
// arrive without it.
// ---------------------------------------------------------------------------

const NTA_URL = 'https://data.cityofnewyork.us/resource/9nt8-h7nd.geojson';

type Ring = [number, number][];
export interface Neighborhoods {
  features: Array<{ properties: { ntaname: string }; geometry: { coordinates: Ring[][] } }>;
}

export function neighborhoodsUrl(): URL {
  const url = new URL(NTA_URL);
  url.searchParams.set('$select', 'ntaname,the_geom');
  url.searchParams.set('$limit', '1000');
  return url;
}

function inRing([x, y]: [number, number], ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The name, or null outside all of them. A polygon's rings after the first are holes. */
export function neighborhoodAt(point: [number, number], areas: Neighborhoods): string | null {
  const found = areas.features.find((f) =>
    f.geometry.coordinates.some(([outer, ...holes]) => inRing(point, outer) && !holes.some((h) => inRing(point, h))),
  );
  return found?.properties.ntaname ?? null;
}
