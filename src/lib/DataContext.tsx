import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type {
  AccessFactors,
  CompareWeights,
  Dataset,
  FeedstockId,
  District,
  LocationSel,
  SugarMillData,
  TalukaData,
} from "./types";
import { expandToTalukas } from "./talukas";

type Ctx = {
  dataset: Dataset | null;
  /** Areas the catchment sums over: talukas where taluka data exists, districts elsewhere. */
  units: District[];
  talukas: TalukaData | null;
  sugarMills: SugarMillData | null;
  loading: boolean;
  error: string | null;
  location: LocationSel;
  setLocation: (l: LocationSel) => void;
  radiusKm: number;
  setRadiusKm: (n: number) => void;
  roadFactor: number;
  setRoadFactor: (n: number) => void;
  feedstockFilter: FeedstockId[];
  setFeedstockFilter: (ids: FeedstockId[]) => void;
  factors: AccessFactors;
  setFactors: (f: AccessFactors) => void;
  compareWeights: CompareWeights;
  setCompareWeights: (w: CompareWeights) => void;
  savedSites: { id: string; label: string; location: LocationSel; radiusKm: number }[];
  saveSite: (label?: string) => void;
  removeSite: (id: string) => void;
};

const DataCtx = createContext<Ctx | null>(null);

export function DataProvider({ children }: { children: ReactNode }) {
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [sugarMills, setSugarMills] = useState<SugarMillData | null>(null);
  const [talukas, setTalukas] = useState<TalukaData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [location, setLocation] = useState<LocationSel>({ mode: "district", districtId: "Haryana|Hisar" });
  const [radiusKm, setRadiusKm] = useState(100);
  const [roadFactor, setRoadFactor] = useState(1.3);
  const [feedstockFilter, setFeedstockFilter] = useState<FeedstockId[]>([]);
  const [factors, setFactors] = useState<AccessFactors>({
    collectionEfficiency: 0.65,
    competingUseFactor: 0.85,
    logisticsAccessFactor: 0.9,
  });
  const [compareWeights, setCompareWeights] = useState<CompareWeights>({
    surplus: 35,
    accessible: 25,
    diversity: 20,
    proximity: 20,
  });
  const [savedSites, setSavedSites] = useState<Ctx["savedSites"]>([]);

  useEffect(() => {
    // Taluka locations are optional (districts are used if the file is missing). Wait for
    // them before the first render so the map does not jump from districts to talukas.
    const talukasReady = fetch(`${import.meta.env.BASE_URL}data/talukas.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`talukas.json ${r.status}`);
        return r.json();
      })
      .then((d: TalukaData) => setTalukas(d))
      .catch(() => setTalukas(null));

    fetch(`${import.meta.env.BASE_URL}data/dataset.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`dataset.json ${r.status}`);
        return r.json();
      })
      .then(async (d: Dataset) => {
        await talukasReady;
        setDataset(d);
        setRoadFactor(d.defaults.roadFactor);
        setRadiusKm(d.defaults.radiiKm.includes(100) ? 100 : d.defaults.radiiKm[2] || 100);
        setFactors({
          collectionEfficiency: d.defaults.collectionEfficiency,
          competingUseFactor: d.defaults.competingUseFactor,
          logisticsAccessFactor: d.defaults.logisticsAccessFactor,
        });
        if (!d.districts.find((x) => x.id === "Haryana|Hisar") && d.districts[0]) {
          setLocation({ mode: "district", districtId: d.districts[0].id });
        }
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));

    // Sugar mills are optional: the explorer still works if this file is missing.
    fetch(`${import.meta.env.BASE_URL}data/sugar_mills.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`sugar_mills.json ${r.status}`);
        return r.json();
      })
      .then((d: SugarMillData) => setSugarMills(d))
      .catch(() => setSugarMills(null));
  }, []);

  const units = useMemo(
    () => (dataset ? expandToTalukas(dataset.districts, talukas) : []),
    [dataset, talukas]
  );

  const value = useMemo<Ctx>(
    () => ({
      dataset,
      units,
      talukas,
      sugarMills,
      loading,
      error,
      location,
      setLocation,
      radiusKm,
      setRadiusKm,
      roadFactor,
      setRoadFactor,
      feedstockFilter,
      setFeedstockFilter,
      factors,
      setFactors,
      compareWeights,
      setCompareWeights,
      savedSites,
      saveSite: (label) => {
        const id = `${Date.now()}`;
        const d =
          location.mode === "district"
            ? dataset?.districts.find((x) => x.id === location.districtId)
            : null;
        const auto =
          location.mode === "custom"
            ? location.label || `${location.lat.toFixed(2)}, ${location.lon.toFixed(2)}`
            : d
              ? `${d.district}, ${d.state}`
              : "Site";
        setSavedSites((prev) => [...prev, { id, label: label || auto, location, radiusKm }]);
      },
      removeSite: (id) => setSavedSites((prev) => prev.filter((s) => s.id !== id)),
    }),
    [
      dataset,
      units,
      talukas,
      sugarMills,
      loading,
      error,
      location,
      radiusKm,
      roadFactor,
      feedstockFilter,
      factors,
      compareWeights,
      savedSites,
    ]
  );

  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

export function useData() {
  const ctx = useContext(DataCtx);
  if (!ctx) throw new Error("useData outside provider");
  return ctx;
}
