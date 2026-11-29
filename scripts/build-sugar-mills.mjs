import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const XLSX = require("xlsx");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CSV = process.env.SUGAR_MILLS_CSV || join(ROOT, "data", "sugar_mills.csv");
const DATASET = join(ROOT, "public", "data", "dataset.json");
const OUT = join(ROOT, "public", "data", "sugar_mills.json");
const TALUKAS = join(ROOT, "public", "data", "talukas.json");

/** Pipeline state code -> state name used in dataset.json */
const STATE_BY_CODE = {
  MH: "Maharashtra",
  TN: "Tamil Nadu",
  UP: "Uttar Pradesh",
  GJ: "Gujarat",
  MP: "Madhya Pradesh",
  KA: "Karnataka",
  AP: "Andhra Pradesh",
  BR: "Bihar",
  PB: "Punjab",
  HR: "Haryana",
  UK: "Uttarakhand",
  OR: "Odisha",
  WB: "West Bengal",
  AS: "Assam",
  RJ: "Rajasthan",
  CG: "Chhattisgarh",
  KL: "Kerala",
  PY: "Puducherry",
  NL: "Nagaland",
  GA: "Goa",
  DN: "The Dadra And Nagar Haveli And Daman And Diu",
};

/** Older or alternate spellings used in the 2012 mill list -> current district name (normalised). */
const DISTRICT_ALIASES = {
  sholapur: "solapur",
  soloapur: "solapur",
  buldana: "buldhana",
  ahmednagar: "ahilyanagar",
  ahmadnagar: "ahilyanagar",
  nasik: "nashik",
  thana: "thane",
  khandwa: "khandwa",
  khargone: "khargone",
  khargaone: "khargone",
  narsinghpur: "narsimhapur",
  narsingpur: "narsimhapur",
  tiruchirapalli: "tiruchirappalli",
  tiruchirappali: "tiruchirappalli",
  dharamapuri: "dharmapuri",
  puddukotai: "pudukkottai",
  permablur: "perambalur",
  villupuram: "viluppuram",
  "villupuram r p": "viluppuram",
  periyar: "erode",
  barabanki: "bara banki",
  raibareilly: "rae bareli",
  "rai bareilly": "rae bareli",
  maharajganj: "mahrajganj",
  lakhimpurkheri: "kheri",
  "lakhimpur kheri": "kheri",
  shahajahanpur: "shahjahanpur",
  shahajanpur: "shahjahanpur",
  baharaich: "bahraich",
  badaun: "budaun",
  muradabad: "moradabad",
  mooradabad: "moradabad",
  farukhabad: "farrukhabad",
  merut: "meerut",
  muzzaffarnagar: "muzaffarnagar",
  faizabad: "ayodhya",
  padrauna: "kushinagar",
  "j p nagar": "amroha",
  chhotaudepur: "chhotaudepur",
  "chhota udepur": "chhotaudepur",
  // Karnataka
  belgaum: "belagavi",
  belgum: "belagavi",
  bellary: "ballari",
  bijapur: "vijayapura",
  mysore: "mysuru",
  shimoga: "shivamogga",
  gulburga: "kalaburagi",
  gulbarga: "kalaburagi",
  "south kanara": "dakshina kannada",
  "bagalkot karnataka": "bagalkote",
  bagalkot: "bagalkote",
  // Andhra Pradesh / Telangana (2012 list uses undivided AP)
  mahaboodnagar: "mahabubnagar",
  cuddapah: "y s r kadapa",
  chattor: "chittoor",
  nallore: "sri potti sriramulu nellore",
  nellore: "sri potti sriramulu nellore",
  // Bihar, Haryana, Punjab and others
  "west champaran": "pashchim champaran",
  "east champaran": "purbi champaran",
  sonepet: "sonipat",
  ropar: "rupnagar",
  jallandar: "jalandhar",
  muktsar: "sri muktsar sahib",
  midnapur: "purba medinipur",
  sibsagar: "sivasagar",
  nowgong: "nagaon",
  karimganj: "sribhumi",
  sriganganagar: "ganganagar",
  kavardha: "kabeerdham",
  quilon: "kollam",
  palghat: "palakkad",
  pondicherry: "puducherry",
  // Uttar Pradesh and Tamil Nadu
  kanpur: "kanpur nagar",
  bareily: "bareilly",
  dharampuri: "dharmapuri",
  sivganga: "sivaganga",
  tirupattur: "tirupathur",
  "sitapur sadar": "sitapur",
  "chegalpattu mgr": "chengalpattu",
  chgengalpattu: "chengalpattu",
  "thiruvannamalai sambuvarayar": "tiruvannamalai",
  tiruvannanalai: "tiruvannamalai",
};

/** Factory village / taluka -> district, where the 2012 list names only the village (state|taluka). */
const TALUKA_HINTS = {
  "Uttar Pradesh|bilaspur": "rampur",
  "Uttar Pradesh|belrayan": "kheri",
  "Uttar Pradesh|maholi": "sitapur",
  "Uttar Pradesh|rudhauli": "basti",
  "Uttar Pradesh|dhadha bujurg": "kushinagar",
  "Uttar Pradesh|bikapur": "hardoi",
  "Uttar Pradesh|hasanpur": "amroha",
  "Uttar Pradesh|thakurdwara": "moradabad",
  "Uttar Pradesh|ghughli": "mahrajganj",
  "Uttar Pradesh|munderwa": "basti",
  "Uttar Pradesh|chhitouni": "kushinagar",
  "Uttar Pradesh|unit nawabganj": "gonda",
  "Uttar Pradesh|unit nandganj": "ghazipur",
  "Tamil Nadu|nellikuppa": "cuddalore",
  "Tamil Nadu|ambika": "cuddalore",
  "Tamil Nadu|chidambaram": "cuddalore",
  "Tamil Nadu|ullundarpet": "kallakurichi",
  "Tamil Nadu|thiruarroram": "thiruvarur",
  "Tamil Nadu|ambur": "tirupathur",
  "Tamil Nadu|cheyyar": "tiruvannamalai",
  "Tamil Nadu|pollur": "tiruvannamalai",
  "Tamil Nadu|palalyaseevaram": "chengalpattu",
  "Tamil Nadu|udumbiyam": "perambalur",
  "Tamil Nadu|ambasamundram": "tirunelveli",
  "Tamil Nadu|villupuram": "viluppuram",
};

/** States whose 2012 mill list was filed under an older, larger state. */
const STATE_FALLBACKS = {
  "Andhra Pradesh": ["Telangana"],
};

/** Old composite districts: use the factory's own village/taluka to pick the new district. */
const OLD_DISTRICT_PARENTS = new Set(["south arcot", "north arcot"]);

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[n];
}

function similarity(a, b) {
  const longest = Math.max(a.length, b.length);
  return longest ? 1 - levenshtein(a, b) / longest : 0;
}

/** Name variants for a dataset district, e.g. "Khandwa (East Nimar)" -> khandwa east nimar, khandwa */
function districtKeys(name) {
  const keys = new Set([norm(name)]);
  const bare = norm(String(name).replace(/\(.*?\)/g, ""));
  if (bare) keys.add(bare);
  keys.add(norm(name).replace(/ /g, ""));
  return [...keys];
}

function cleanDistrictText(raw) {
  let text = String(raw || "").trim();
  if (!text) return "";
  text = text.split(".")[0]; // "Bijnor. Balrampur Chini Mills Ltd" -> "Bijnor"
  text = text.replace(/\bu\.?\s?p\.?\b/gi, "").trim();
  return norm(text);
}

function buildMatcher(districts) {
  const byState = new Map();
  for (const d of districts) {
    if (!byState.has(d.state)) byState.set(d.state, []);
    byState.get(d.state).push(d);
  }
  const index = new Map();
  for (const [state, list] of byState) {
    const map = new Map();
    for (const d of list) for (const k of districtKeys(d.district)) map.set(k, d);
    index.set(state, { list, map });
  }

  function lookup(state, text, { fuzzy = true } = {}) {
    const bucket = index.get(state);
    if (!bucket || !text) return null;
    if (bucket.map.has(text)) return { district: bucket.map.get(text), how: "exact" };
    const key = DISTRICT_ALIASES[text] || text;
    if (bucket.map.has(key)) return { district: bucket.map.get(key), how: key === text ? "exact" : "alias" };
    if (bucket.map.has(key.replace(/ /g, ""))) {
      return { district: bucket.map.get(key.replace(/ /g, "")), how: "exact" };
    }
    if (!fuzzy) return null;
    let best = null;
    let bestScore = 0;
    let tie = false;
    for (const [k, d] of bucket.map) {
      const s = similarity(key, k);
      if (s > bestScore + 1e-9) {
        best = d;
        bestScore = s;
        tie = false;
      } else if (Math.abs(s - bestScore) <= 1e-9 && best && best.id !== d.id) {
        tie = true;
      }
    }
    if (best && bestScore >= 0.8 && !tie) return { district: best, how: "fuzzy" };
    return null;
  }

  return { lookup };
}

/** Taluka centres (from build-talukas.mjs), grouped by dataset district. Optional input. */
function loadTalukaIndex() {
  if (!existsSync(TALUKAS)) return new Map();
  const data = JSON.parse(readFileSync(TALUKAS, "utf8"));
  const byDistrict = new Map();
  for (const t of data.talukas) {
    const list = byDistrict.get(t.districtId) || [];
    list.push({ ...t, key: norm(String(t.taluka).replace(/\(.*?\)/g, "")) });
    byDistrict.set(t.districtId, list);
  }
  return byDistrict;
}

/** Find the mill's own taluka inside its district: exact name first, then a close, unambiguous spelling. */
function findTaluka(index, districtId, texts) {
  const list = index.get(districtId);
  if (!list) return null;
  for (const text of texts) {
    if (!text) continue;
    const exact = list.filter((t) => t.key === text);
    if (exact.length === 1) return exact[0];
  }
  for (const text of texts) {
    if (!text || text.length < 4) continue;
    const scored = list
      .map((t) => ({ t, s: similarity(text, t.key) }))
      .sort((a, b) => b.s - a.s);
    if (scored[0] && scored[0].s >= 0.85 && (!scored[1] || scored[0].s - scored[1].s >= 0.1)) return scored[0].t;
  }
  return null;
}

function main() {
  const dataset = JSON.parse(readFileSync(DATASET, "utf8"));
  const matcher = buildMatcher(dataset.districts);
  const talukaIndex = loadTalukaIndex();
  let atTaluka = 0;

  const wb = XLSX.read(readFileSync(CSV, "utf8"), { type: "string", raw: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: true });

  const mills = [];
  const unplaced = [];
  const inactive = [];
  const how = { exact: 0, alias: 0, taluka: 0, fuzzy: 0 };

  rows.forEach((r, i) => {
    const code = String(r.state_code || "").trim();
    const state = STATE_BY_CODE[code];
    const factory = String(r.factory || "").trim();
    if (!state || !factory) return;

    const includeRaw = String(r.include ?? "").trim();
    if (includeRaw !== "" && num(includeRaw) === 0) {
      inactive.push(factory);
      return;
    }

    const districtCandidates = [...new Set([norm(r.district), cleanDistrictText(r.district)].filter(Boolean))];
    const talukaText = cleanDistrictText(r.taluka);
    const shortText = cleanDistrictText(r.short_name);
    const searchStates = [state, ...(STATE_FALLBACKS[state] || [])];

    let hit = null;
    const skipDistrict = districtCandidates.some((c) => OLD_DISTRICT_PARENTS.has(c));
    if (!skipDistrict) {
      for (const st of searchStates) {
        for (const c of districtCandidates) {
          hit = matcher.lookup(st, c);
          if (hit) break;
        }
        if (hit) break;
      }
    }
    let route = hit ? hit.how : "";
    if (hit) how[hit.how] += 1;
    if (!hit) {
      const hint = TALUKA_HINTS[`${state}|${talukaText}`] || TALUKA_HINTS[`${state}|${shortText}`];
      if (hint) hit = matcher.lookup(state, hint);
      if (!hit) {
        for (const st of searchStates) {
          hit =
            matcher.lookup(st, talukaText, { fuzzy: false }) ||
            matcher.lookup(st, shortText, { fuzzy: false });
          if (hit) break;
        }
      }
      if (hit) {
        how.taluka += 1;
        route = "taluka";
      }
    }
    if (process.env.SHOW_MATCH && hit && (route === "fuzzy" || route === "taluka")) {
      console.log(`  ${route.toUpperCase()} ${state} | "${r.district}" / "${r.taluka}" -> ${hit.district.district}`);
    }
    if (!hit) {
      unplaced.push({ state, factory, district: r.district, taluka: r.taluka });
      return;
    }

    const d = hit.district;
    const talukaHit = findTaluka(talukaIndex, d.id, [talukaText, shortText].filter(Boolean));
    if (talukaHit) atTaluka += 1;
    const k = (v) => Math.round((num(v) / 1000) * 1000) / 1000;
    mills.push({
      id: `${code}-${String(r.factory_code || i)}-${i}`,
      state,
      factory,
      shortName: String(r.short_name || "").trim(),
      districtId: d.id,
      district: d.district,
      sourceDistrict: String(r.district || "").trim(),
      taluka: String(r.taluka || "").trim(),
      lat: talukaHit ? talukaHit.lat : d.lat,
      lon: talukaHit ? talukaHit.lon : d.lon,
      locatedAt: talukaHit ? "taluka" : "district",
      ratedTcd: Math.round(num(r.rated_tcd)),
      caneKtpa: k(r.cane_crushed_used_t),
      bagasseSurplusKtpa: k(r.bagasse_surplus_t),
      pressMudKtpa: k(r.press_mud_t),
      caneTrashSurplusKtpa: k(r.cane_trash_surplus_t),
      basis: num(r.cane_crushed_reported_t) > 0 ? "reported" : "estimated",
    });
  });

  const byState = {};
  for (const m of mills) byState[m.state] = (byState[m.state] || 0) + 1;

  const out = {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: "Profile of Sugar Mills (2012) + state workbooks (MH, GJ, MP)",
    notes: [
      "Mills sit at the centre of their taluka where the taluka is known, otherwise at their district HQ point.",
      "Where no reported crush exists, cane crushed = rated TCD × 150 days × 0.92.",
      "Bagasse surplus = 21.2% of bagasse (0.2855 t/t cane) after mill steam needs; press mud 0.035 t/t cane; cane trash 0.4 t/t cane, surplus share per state workbook.",
      "Press mud and cane trash are also counted inside the district feedstock totals; do not add the two together.",
    ],
    totals: {
      mills: mills.length,
      placed: mills.length,
      unplaced: unplaced.length,
      inactive: inactive.length,
    },
    byState,
    mills,
  };

  writeFileSync(OUT, JSON.stringify(out));
  console.log(`Wrote ${mills.length} sugar mills → public/data/sugar_mills.json`);
  console.log(`  matched by district: exact ${how.exact}, alias ${how.alias}, fuzzy ${how.fuzzy}; by taluka/short name ${how.taluka}`);
  console.log(`  at taluka centre ${atTaluka}, at district HQ ${mills.length - atTaluka}`);
  console.log(`  unplaced ${unplaced.length}, inactive (excluded) ${inactive.length}`);
  for (const code of ["MH", "TN", "UP", "GJ", "MP"]) {
    const state = STATE_BY_CODE[code];
    const miss = unplaced.filter((u) => u.state === state).length;
    console.log(`  ${code}: placed ${byState[state] || 0}, unplaced ${miss}`);
  }
  if (process.env.SHOW_UNPLACED) {
    for (const u of unplaced) console.log("  UNPLACED", u.state, "|", u.district, "|", u.taluka, "|", u.factory.slice(0, 40));
  }
}

main();
