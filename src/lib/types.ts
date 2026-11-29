export type FeedstockId =
  | "paddy_straw"
  | "wheat_straw"
  | "maize_stover"
  | "mustard_stalk"
  | "cane_trash"
  | "press_mud"
  | "soya_trash"
  | "of_msw";

export type FeedstockMeta = {
  id: FeedstockId;
  label: string;
  col?: string;
  cbgYieldTPerT: number | null;
  moisturePct: number;
  gcvKcalPerKg: number;
  ashPct: number;
  seasonality: string;
  availability: string;
};

export type District = {
  id: string;
  state: string;
  district: string;
  lat: number;
  lon: number;
  feedstocks: Record<string, number>;
  totalSurplusKtpa: number;
  /** Set when this row is one taluka of a district (see `expandToTalukas`). */
  taluka?: string;
  /** Dataset district this taluka belongs to. */
  parentId?: string;
};

export type Taluka = {
  id: string;
  state: string;
  districtId: string;
  district: string;
  taluka: string;
  lat: number;
  lon: number;
  /** Share (0–1) of the district total assigned to this taluka. */
  weight: number;
  workbookKtpa: number;
  match: string;
};

export type TalukaData = {
  version: number;
  generatedAt: string;
  source: string;
  notes: string[];
  totals: { talukas: number; districts: number; unplaced: number };
  byState: Record<string, number>;
  matches: Record<string, number>;
  talukas: Taluka[];
};

export type Dataset = {
  version: number;
  generatedAt: string;
  source: string;
  notes: string[];
  defaults: {
    roadFactor: number;
    radiiKm: number[];
    plantDaysPa: number;
    earthRadiusKm: number;
    collectionEfficiency: number;
    competingUseFactor: number;
    logisticsAccessFactor: number;
  };
  feedstocks: FeedstockMeta[];
  districts: District[];
  states: string[];
};

export type LocationSel =
  | { mode: "district"; districtId: string; talukaId?: string }
  | { mode: "custom"; lat: number; lon: number; label?: string };

export type AccessFactors = {
  collectionEfficiency: number;
  competingUseFactor: number;
  logisticsAccessFactor: number;
};

export type SugarMill = {
  id: string;
  state: string;
  factory: string;
  shortName: string;
  districtId: string;
  district: string;
  /** District text as printed in the source list (older spellings possible). */
  sourceDistrict: string;
  taluka: string;
  /** Taluka centre when the mill's taluka was found, otherwise the district HQ point. */
  lat: number;
  lon: number;
  locatedAt: "taluka" | "district";
  ratedTcd: number;
  caneKtpa: number;
  bagasseSurplusKtpa: number;
  pressMudKtpa: number;
  caneTrashSurplusKtpa: number;
  /** "reported" crush from a state workbook, or "estimated" from rated TCD. */
  basis: "reported" | "estimated";
};

export type SugarMillData = {
  version: number;
  generatedAt: string;
  source: string;
  notes: string[];
  totals: { mills: number; placed: number; unplaced: number; inactive: number };
  byState: Record<string, number>;
  mills: SugarMill[];
};

export type CompareWeights = {
  surplus: number;
  accessible: number;
  diversity: number;
  proximity: number;
};
