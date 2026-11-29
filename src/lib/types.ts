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
  | { mode: "district"; districtId: string }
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
  /** District HQ point of the district the mill sits in. */
  lat: number;
  lon: number;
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
  security: number;
};
