import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { LocationPicker } from "../components/LocationPicker";
import { CatchmentMap } from "../components/CatchmentMap";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { useData } from "../lib/DataContext";
import { buildCatchment } from "../lib/catchment";
import { optimiseRadius } from "../lib/optimiser";
import { supplySecurityScore } from "../lib/security";
import { analyseSugarMills } from "../lib/sugarMills";

export function ExplorerPage() {
  const {
    dataset,
    sugarMills,
    loading,
    error,
    location,
    radiusKm,
    setRadiusKm,
    roadFactor,
    feedstockFilter,
    factors,
  } = useData();
  const [focusDistrict, setFocusDistrict] = useState<string | null>(null);
  const filter = feedstockFilter.length ? feedstockFilter : null;

  const catchment = useMemo(() => {
    if (!dataset) return null;
    return buildCatchment({
      sel: location,
      districts: dataset.districts,
      feedstocks: dataset.feedstocks,
      radiusKm,
      roadFactor,
      feedstockFilter: filter,
      factors,
    });
  }, [dataset, location, radiusKm, roadFactor, filter, factors]);

  const optimiser = useMemo(() => {
    if (!dataset) return null;
    return optimiseRadius({
      sel: location,
      districts: dataset.districts,
      feedstocks: dataset.feedstocks,
      radiiKm: dataset.defaults.radiiKm,
      roadFactor,
      feedstockFilter: filter,
      factors,
    });
  }, [dataset, location, roadFactor, filter, factors]);

  const security = useMemo(() => {
    if (!catchment || !dataset) return null;
    return supplySecurityScore(catchment, dataset.feedstocks);
  }, [catchment, dataset]);

  const millSupply = useMemo(() => {
    if (!catchment || !dataset || !sugarMills) return null;
    return analyseSugarMills(catchment, sugarMills.mills, dataset.defaults.earthRadiusKm);
  }, [catchment, dataset, sugarMills]);

  const focused = catchment?.districts.find((d) => d.id === focusDistrict) || null;

  if (loading) return <div className="state">Loading district biomass dataset…</div>;
  if (error) return <div className="state error">{error}</div>;
  if (!dataset || !catchment || !security || !optimiser) {
    return <div className="state">No catchment for this location. Pick a district above.</div>;
  }

  return (
    <div className="explorer">
      <LocationPicker />

      <section className="map-panel">
        <div className="map-panel-head">
          <div>
            <h1>{catchment.origin.label}</h1>
            <p>
              {catchment.districtCount} districts in {catchment.radiusKm} km · {catchment.feedstockCount}{" "}
              feedstocks · avg haul {catchment.avgDistanceKm} km
            </p>
          </div>
          <div className="kpi-inline">
            <div>
              <span>Surplus</span>
              <b>{catchment.ladder.surplusKtpa}</b>
              <small>KTPA</small>
            </div>
            <div>
              <span>Accessible</span>
              <b>{catchment.ladder.accessibleKtpa}</b>
              <small>KTPA</small>
            </div>
            <div>
              <span>Realistic</span>
              <b>{catchment.ladder.realisticKtpa}</b>
              <small>KTPA</small>
            </div>
            <div>
              <span>Security</span>
              <b>{security.score}</b>
              <small>{security.grade}</small>
            </div>
            <button type="button" className="btn" onClick={() => setRadiusKm(optimiser.recommendedKm)}>
              Optimal {optimiser.recommendedKm} km
            </button>
          </div>
        </div>

        <ErrorBoundary fallback={<div className="state error">Map failed — tables below still work.</div>}>
          <CatchmentMap
            origin={catchment.origin}
            radiusKm={catchment.radiusKm}
            roadFactor={catchment.roadFactor}
            districts={catchment.districts}
            selectedDistrictId={focusDistrict}
            onSelectDistrict={setFocusDistrict}
            height={540}
          />
        </ErrorBoundary>

        {focused && (
          <div className="focus-bar">
            <strong>
              {focused.district}, {focused.state}
            </strong>
            <span>
              {focused.selectedSurplusKtpa} KTPA · {focused.distanceKm} km · {focused.pctOfCatchment}% of catchment
            </span>
            <div className="mini-feeds">
              {Object.entries(focused.selectedFeedstocks)
                .sort((a, b) => b[1] - a[1])
                .map(([k, v]) => (
                  <span key={k}>
                    {dataset.feedstocks.find((f) => f.id === k)?.label.split(" /")[0]}: {v}
                  </span>
                ))}
            </div>
          </div>
        )}
      </section>

      <div className="grid-2-lg">
        <section className="panel">
          <header className="panel-head">
            <h2>Feedstocks</h2>
            <p>Surplus in catchment</p>
          </header>
          <div className="chart-box">
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={catchment.feedstockTotals.slice(0, 8)}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} angle={-18} textAnchor="end" height={56} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="surplusKtpa" fill="#1f6b4a" radius={[4, 4, 0, 0]} name="KTPA" />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Feedstock</th>
                  <th>KTPA</th>
                  <th>%</th>
                  <th>Moist.</th>
                  <th>GCV</th>
                  <th>Ash</th>
                  <th>Season</th>
                </tr>
              </thead>
              <tbody>
                {catchment.feedstockTotals.map((f) => {
                  const meta = dataset.feedstocks.find((x) => x.id === f.id);
                  return (
                    <tr key={f.id}>
                      <td>{f.label}</td>
                      <td>{f.surplusKtpa}</td>
                      <td>{f.pct}%</td>
                      <td>{meta?.moisturePct ?? "—"}%</td>
                      <td>{meta?.gcvKcalPerKg ?? "—"}</td>
                      <td>{meta?.ashPct ?? "—"}%</td>
                      <td className="muted">{meta?.seasonality ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <header className="panel-head">
            <h2>Radius optimiser</h2>
            <p>Recommended {optimiser.recommendedKm} km</p>
          </header>
          <ul className="rationale">
            {optimiser.rationale.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Radius</th>
                  <th>Surplus</th>
                  <th>Realistic</th>
                  <th>Δ KTPA</th>
                  <th>Δ/km</th>
                  <th>Feeds</th>
                  <th>Avg km</th>
                  <th>Score</th>
                </tr>
              </thead>
              <tbody>
                {optimiser.options.map((o) => (
                  <tr key={o.radiusKm} className={o.radiusKm === optimiser.recommendedKm ? "hi" : ""}>
                    <td>
                      <button type="button" className="linkish" onClick={() => setRadiusKm(o.radiusKm)}>
                        {o.radiusKm} km
                      </button>
                    </td>
                    <td>{o.catchment.ladder.surplusKtpa}</td>
                    <td>{o.catchment.ladder.realisticKtpa}</td>
                    <td>{o.incrementalKtpa}</td>
                    <td>{o.incrementalPerKm}</td>
                    <td>{o.diversity}</td>
                    <td>{o.catchment.avgDistanceKm}</td>
                    <td>{o.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div className="grid-2-lg">
        <section className="panel">
          <header className="panel-head">
            <h2>Supply security · {security.score}/100</h2>
            <p>{security.grade}</p>
          </header>
          <div className="sec-bars">
            {security.components.map((c) => (
              <div key={c.key} className="sec-row">
                <div className="sec-meta">
                  <span>{c.label}</span>
                  <b>{Math.round(c.score)}</b>
                </div>
                <div className="bar">
                  <i style={{ width: `${c.score}%` }} />
                </div>
              </div>
            ))}
          </div>
          <ul className="risks">
            {security.risks.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <header className="panel-head">
            <h2>Sugar mills</h2>
            <p>Mill by-products inside the catchment</p>
          </header>
          {!sugarMills && <p className="muted">Sugar mill data could not be loaded.</p>}
          {millSupply && (
            <>
              <div className="mill-kpis">
                <div>
                  <span>Mills</span>
                  <b>{millSupply.count}</b>
                  <small>in {millSupply.districtCount} district{millSupply.districtCount === 1 ? "" : "s"}</small>
                </div>
                <div>
                  <span>Crushing</span>
                  <b>{millSupply.ratedTcd.toLocaleString("en-IN")}</b>
                  <small>TCD</small>
                </div>
                <div>
                  <span>Bagasse surplus</span>
                  <b>{millSupply.bagasseSurplusKtpa}</b>
                  <small>KTPA</small>
                </div>
                <div>
                  <span>Press mud</span>
                  <b>{millSupply.pressMudKtpa}</b>
                  <small>KTPA</small>
                </div>
                <div>
                  <span>Cane trash surplus</span>
                  <b>{millSupply.caneTrashSurplusKtpa}</b>
                  <small>KTPA</small>
                </div>
                <div>
                  <span>Mill residue</span>
                  <b>{millSupply.residueKtpa}</b>
                  <small>KTPA</small>
                </div>
              </div>
              <ul className="rationale">
                {millSupply.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      {millSupply && millSupply.count > 0 && (
        <section className="panel">
          <header className="panel-head">
            <h2>Sugar mills in catchment</h2>
            <p>Ranked by surplus residue · taluka as listed by the mill</p>
          </header>
          <div className="table-wrap tall">
            <table>
              <thead>
                <tr>
                  <th>Mill</th>
                  <th>Taluka</th>
                  <th>District</th>
                  <th>State</th>
                  <th>Distance</th>
                  <th>Rated TCD</th>
                  <th>Cane KTPA</th>
                  <th>Bagasse</th>
                  <th>Press mud</th>
                  <th>Cane trash</th>
                  <th>Total</th>
                  <th>Crush</th>
                </tr>
              </thead>
              <tbody>
                {millSupply.mills.map((m) => (
                  <tr key={m.id} className={m.districtId === focusDistrict ? "hi" : ""} onClick={() => setFocusDistrict(m.districtId)}>
                    <td>{m.factory}</td>
                    <td>{m.taluka || "—"}</td>
                    <td>{m.district}</td>
                    <td>{m.state}</td>
                    <td>{m.distanceKm} km</td>
                    <td>{m.ratedTcd.toLocaleString("en-IN")}</td>
                    <td>{Number(m.caneKtpa.toFixed(1))}</td>
                    <td>{Number(m.bagasseSurplusKtpa.toFixed(1))}</td>
                    <td>{Number(m.pressMudKtpa.toFixed(1))}</td>
                    <td>{Number(m.caneTrashSurplusKtpa.toFixed(1))}</td>
                    <td>
                      <b>{Number(m.residueKtpa.toFixed(1))}</b>
                    </td>
                    <td className="muted">{m.basis}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="panel">
        <header className="panel-head">
          <h2>Districts in catchment</h2>
          <p>Click a row or map point to inspect</p>
        </header>
        <div className="table-wrap tall">
          <table>
            <thead>
              <tr>
                <th>District</th>
                <th>State</th>
                <th>Distance</th>
                <th>Surplus KTPA</th>
                <th>% catchment</th>
              </tr>
            </thead>
            <tbody>
              {catchment.districts.map((d) => (
                <tr
                  key={d.id}
                  className={d.id === focusDistrict ? "hi" : ""}
                  onClick={() => setFocusDistrict(d.id)}
                >
                  <td>{d.district}</td>
                  <td>{d.state}</td>
                  <td>{d.distanceKm} km</td>
                  <td>{d.selectedSurplusKtpa}</td>
                  <td>{d.pctOfCatchment}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
