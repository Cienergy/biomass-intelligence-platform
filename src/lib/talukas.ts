import type { District, TalukaData } from "./types";

/**
 * Replace a district with its talukas wherever taluka data exists.
 *
 * Each taluka gets the district's feedstocks multiplied by its share, so district totals
 * (and the feedstock filter) stay exactly as in the dataset; only the geography gets finer.
 * Districts without taluka data stay as a single point.
 */
export function expandToTalukas(districts: District[], data: TalukaData | null): District[] {
  if (!data) return districts;

  const byDistrict = new Map<string, TalukaData["talukas"]>();
  for (const t of data.talukas) {
    const list = byDistrict.get(t.districtId);
    if (list) list.push(t);
    else byDistrict.set(t.districtId, [t]);
  }

  const out: District[] = [];
  for (const d of districts) {
    const talukas = byDistrict.get(d.id);
    if (!talukas?.length) {
      out.push(d);
      continue;
    }
    for (const t of talukas) {
      const feedstocks: Record<string, number> = {};
      for (const [k, v] of Object.entries(d.feedstocks)) {
        feedstocks[k] = Math.round(v * t.weight * 1e4) / 1e4;
      }
      out.push({
        id: t.id,
        state: d.state,
        district: d.district,
        taluka: t.taluka,
        parentId: d.id,
        lat: t.lat,
        lon: t.lon,
        feedstocks,
        totalSurplusKtpa: Math.round(d.totalSurplusKtpa * t.weight * 1e4) / 1e4,
      });
    }
  }
  return out;
}

/** "Ambarnath, Thane" for a taluka row, plain district name otherwise. */
export function areaLabel(d: { taluka?: string; district: string }) {
  return d.taluka ? `${d.taluka}, ${d.district}` : d.district;
}
