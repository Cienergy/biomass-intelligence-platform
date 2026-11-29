import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const XLSX = require("xlsx");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const POINTS = join(ROOT, "data", "taluka_points.csv");
const SUMMARY = join(ROOT, "data", "taluka_summary.csv");
const DATASET = join(ROOT, "public", "data", "dataset.json");
const OUT = join(ROOT, "public", "data", "talukas.json");

/** Workbook district name (normalised) -> dataset district name. Split-off districts map to their parent. */
const DISTRICT_ALIASES = {
  "Gujarat|ahmadabad": "Ahmedabad",
  "Gujarat|aravalli": "Arvalli",
  "Gujarat|chhota udepur": "Chhotaudepur",
  "Gujarat|dang": "Dangs",
  "Gujarat|dohad": "Dahod",
  "Madhya Pradesh|maihar": "Satna",
  "Madhya Pradesh|mauganj": "Rewa",
  "Madhya Pradesh|pandhurna": "Chhindwara",
};

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function readCsv(path) {
  const wb = XLSX.read(readFileSync(path, "utf8"), { type: "string", raw: true });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: true });
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function main() {
  const dataset = JSON.parse(readFileSync(DATASET, "utf8"));
  const byName = new Map();
  for (const d of dataset.districts) byName.set(`${d.state}|${norm(d.district)}`, d);

  const summary = new Map();
  for (const r of readCsv(SUMMARY)) {
    summary.set(`${r.state}|${norm(r.district)}|${norm(r.taluka)}`, num(r.crop_surplus_t));
  }

  const rows = [];
  const unplaced = [];
  const matches = {};
  for (const r of readCsv(POINTS)) {
    const lat = Number(r.lat);
    const lon = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || r.lat === "" || r.lon === "") {
      unplaced.push(`${r.state} | ${r.district} | ${r.taluka}`);
      continue;
    }
    const key = norm(r.district);
    const alias = DISTRICT_ALIASES[`${r.state}|${key}`];
    const district = alias ? byName.get(`${r.state}|${norm(alias)}`) : byName.get(`${r.state}|${key}`);
    if (!district) {
      unplaced.push(`${r.state} | ${r.district} | ${r.taluka} (district not in dataset)`);
      continue;
    }
    const label = String(r.taluka).startsWith("(") ? district.district : String(r.taluka).trim();
    rows.push({
      state: r.state,
      districtId: district.id,
      district: district.district,
      taluka: label,
      lat: Math.round(lat * 1e4) / 1e4,
      lon: Math.round(lon * 1e4) / 1e4,
      match: r.match,
      workbookKtpa: Math.round((summary.get(`${r.state}|${norm(r.district)}|${norm(r.taluka)}`) || 0)) / 1000,
    });
    matches[r.match] = (matches[r.match] || 0) + 1;
  }

  // Each taluka's share of its district: the district total stays as in the dataset,
  // the workbook decides how it is spread across talukas.
  const sums = new Map();
  const counts = new Map();
  for (const t of rows) {
    sums.set(t.districtId, (sums.get(t.districtId) || 0) + t.workbookKtpa);
    counts.set(t.districtId, (counts.get(t.districtId) || 0) + 1);
  }
  const talukas = rows.map((t, i) => {
    const sum = sums.get(t.districtId) || 0;
    const weight = sum > 0 ? t.workbookKtpa / sum : 1 / counts.get(t.districtId);
    return {
      id: `${t.districtId}|${t.taluka}|${i}`,
      state: t.state,
      districtId: t.districtId,
      district: t.district,
      taluka: t.taluka,
      lat: t.lat,
      lon: t.lon,
      weight: Math.round(weight * 1e5) / 1e5,
      workbookKtpa: t.workbookKtpa,
      match: t.match,
    };
  });

  const districts = new Set(talukas.map((t) => t.districtId));
  const byState = {};
  for (const t of talukas) byState[t.state] = (byState[t.state] || 0) + 1;

  const out = {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: "State taluka workbooks (MH, TN, UP, GJ, MP) located with LGD sub-district boundaries",
    notes: [
      "Each taluka is placed at the centre of its LGD sub-district polygon.",
      "District totals and feedstock mix come from the district dataset; the state workbooks decide how each district is split across its talukas.",
    ],
    totals: { talukas: talukas.length, districts: districts.size, unplaced: unplaced.length },
    byState,
    matches,
    talukas,
  };

  writeFileSync(OUT, JSON.stringify(out));
  console.log(`Wrote ${talukas.length} talukas in ${districts.size} districts → public/data/talukas.json`);
  console.log("  match quality:", JSON.stringify(matches));
  if (unplaced.length) console.log("  unplaced:", unplaced.join("; "));
}

main();
