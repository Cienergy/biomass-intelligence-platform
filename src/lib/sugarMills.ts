import type { CatchmentResult } from "./catchment";
import { transportKm } from "./geo";
import type { SugarMill } from "./types";

export type SugarMillInCatchment = SugarMill & {
  distanceKm: number;
  /** Bagasse surplus + press mud + cane trash surplus, KTPA. */
  residueKtpa: number;
};

export type SugarMillSupply = {
  mills: SugarMillInCatchment[];
  count: number;
  districtCount: number;
  ratedTcd: number;
  caneKtpa: number;
  bagasseSurplusKtpa: number;
  pressMudKtpa: number;
  caneTrashSurplusKtpa: number;
  residueKtpa: number;
  estimatedCount: number;
  notes: string[];
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Sugar mills located inside the catchment (taluka centre where known, else district HQ), with their by-product supply. */
export function analyseSugarMills(
  catchment: CatchmentResult,
  allMills: SugarMill[],
  earthRadiusKm?: number
): SugarMillSupply {
  const mills: SugarMillInCatchment[] = [];
  for (const m of allMills) {
    if (!Number.isFinite(m.lat) || !Number.isFinite(m.lon)) continue;
    const distanceKm = round1(
      transportKm(catchment.origin.lat, catchment.origin.lon, m.lat, m.lon, catchment.roadFactor, earthRadiusKm)
    );
    if (distanceKm > catchment.radiusKm) continue;
    mills.push({
      ...m,
      distanceKm,
      residueKtpa: round1(m.bagasseSurplusKtpa + m.pressMudKtpa + m.caneTrashSurplusKtpa),
    });
  }
  mills.sort((a, b) => b.residueKtpa - a.residueKtpa || a.distanceKm - b.distanceKm);

  const sum = (pick: (m: SugarMillInCatchment) => number) => round1(mills.reduce((s, m) => s + pick(m), 0));
  const estimatedCount = mills.filter((m) => m.basis === "estimated").length;

  const notes: string[] = [];
  if (!mills.length) {
    notes.push("No sugar mills sit inside this radius — widen the radius to find supply.");
  } else {
    if (estimatedCount) {
      notes.push(
        `${estimatedCount} of ${mills.length} mills use estimated crush (rated TCD × 150 days × 0.92); the rest are reported.`
      );
    }
    notes.push(
      "Press mud and cane trash are already inside the district feedstock totals above — do not add them twice. Bagasse is extra, but mills burn most of it in their own boilers (about 21% is surplus)."
    );
  }

  return {
    mills,
    count: mills.length,
    districtCount: new Set(mills.map((m) => m.districtId)).size,
    ratedTcd: Math.round(mills.reduce((s, m) => s + m.ratedTcd, 0)),
    caneKtpa: sum((m) => m.caneKtpa),
    bagasseSurplusKtpa: sum((m) => m.bagasseSurplusKtpa),
    pressMudKtpa: sum((m) => m.pressMudKtpa),
    caneTrashSurplusKtpa: sum((m) => m.caneTrashSurplusKtpa),
    residueKtpa: sum((m) => m.residueKtpa),
    estimatedCount,
    notes,
  };
}
