"""Recompute every number on the Lobster Survival page.

Usage:  pip install pandas scipy statsmodels scikit-learn
        python analyze.py            # downloads the data, writes numbers.json
        python analyze.py data.csv   # uses a copy you already have

Data: Annis, Frederich & Rasher (2025), BCO-DMO dataset 939825, CC BY 4.0.
https://doi.org/10.26008/1912/bco-dmo.939825.1
"""
import json
import sys
import warnings

import numpy as np
import pandas as pd
import statsmodels.formula.api as smf
from scipy.stats import fisher_exact
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import RepeatedStratifiedKFold, cross_val_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OneHotEncoder, PolynomialFeatures, StandardScaler
from statsmodels.stats.anova import anova_lm
from statsmodels.stats.contingency_tables import StratifiedTable
from statsmodels.stats.proportion import proportion_confint

warnings.filterwarnings("ignore")

URL = (
    "https://datadocs.bco-dmo.org/file/6YpXNgKiPO92ZW/"
    "939825_v1_lobster_larvae_growth_and_mortality_data%20.csv"
)
TEMPS = [3, 8, 18, 26, 30]


def load(path):
    d = pd.read_csv(path)
    d.columns = d.columns.str.lower()
    d["year"] = d.source_file.str[:4].astype(int)
    d["stage"] = d.developmental_stage
    d["origin"] = d.rearing_condition.map({"L": "lab", "W": "wild"})

    # Survived = molted to the next stage, or noted as alive when the trial ended.
    # Larvae with neither a molt, a death nor that note have no known outcome.
    d["molted"] = d.molt_date.notna()
    d["still_alive"] = d.notes.fillna("").str.contains("survived")
    d["survived"] = np.select(
        [d.molted | d.still_alive, d.death_date.notna()], [1.0, 0.0], default=np.nan
    )
    # "A" is ambient seawater, not a fixed temperature.
    d["temp"] = pd.to_numeric(d.treatment_temperature, errors="coerce")
    return d


def rate(x):
    n, k = int(x.count()), int(x.sum())
    if n == 0:
        return {"n": 0, "survived": 0}
    lo, hi = proportion_confint(k, n, method="wilson")
    return {"n": n, "survived": k, "pct": round(100 * k / n, 1),
            "low": round(100 * lo, 1), "high": round(100 * hi, 1)}


def lab_vs_wild(d):
    """Stage IV only, the one stage tested from both origins. Lab = reared at 18°C."""
    s4 = d[(d.stage == 4) & d.temp.notna()
           & ((d.origin == "wild") | (d.rearing_temperature == "18"))].dropna(subset=["survived"])
    out = {"by_temp": {}, "by_year": {}}
    for t in TEMPS:
        g = s4[s4.temp == t]
        table = pd.crosstab(g.origin, g.survived).reindex(columns=[0.0, 1.0], fill_value=0)
        out["by_temp"][t] = {o: rate(g[g.origin == o].survived) for o in ("lab", "wild")}
        out["by_temp"][t]["fisher_p"] = float(fisher_exact(table)[1])
    strata = []
    for (year, t), g in s4.groupby(["year", "temp"]):
        out["by_year"][f"{year} {int(t)}C"] = {o: rate(g[g.origin == o].survived) for o in ("lab", "wild")}
        table = pd.crosstab(g.origin, g.survived).reindex(columns=[1.0, 0.0], fill_value=0)
        if (table.sum() > 0).all():
            strata.append(table.loc[["wild", "lab"]].values)
    test = StratifiedTable(strata).test_null_odds(correction=True)
    out["same_year_same_temp_p"] = float(test.pvalue)
    same_diet = s4[(s4.year == 2021)]
    out["2021_brine_shrimp_only"] = {o: rate(same_diet[same_diet.origin == o].survived) for o in ("lab", "wild")}
    out["2021_brine_shrimp_only"]["fisher_p"] = float(fisher_exact(pd.crosstab(same_diet.origin, same_diet.survived))[1])
    cold = s4[s4.temp == 3]
    out["at_3C"] = {"wild_alive_without_molting": int(cold[cold.origin == "wild"].still_alive.sum()),
                    "lab_last_death_day": int(cold[cold.origin == "lab"].time_until_death.max())}
    out["at_30C_last_death_day"] = int(s4[s4.temp == 30].time_until_death.max())
    ambient = d[(d.stage == 4) & d.temp.notna() & (d.rearing_temperature == "A")]
    out["lab_reared_in_ambient_seawater_2021"] = rate(ambient.survived)

    # Count every unknown outcome against the wild group and for the lab group.
    raw = d[(d.stage == 4) & d.temp.notna()
            & ((d.origin == "wild") | (d.rearing_temperature == "18"))].copy()
    raw["worst"] = raw.survived.fillna(raw.origin.eq("lab").astype(float))
    out["unknown_counted_against_wild"] = {
        t: {o: rate(raw[(raw.temp == t) & (raw.origin == o)].worst) for o in ("lab", "wild")} for t in TEMPS}
    return out


def size_model(d):
    m = d[d.temp.notna() & d.molted].copy()
    m["carapace"] = pd.to_numeric(m.carapace_length, errors="coerce")
    m["weight"] = pd.to_numeric(m.dry_weight, errors="coerce")
    m["log_weight"] = np.log(m.weight.where(m.weight > 0))
    m["log_carapace"] = np.log(m.carapace)
    out = {}
    terms = "C(temp, Treatment(18)) + C(stage) + origin + C(year)"
    for y in ("carapace", "log_carapace", "log_weight"):
        g = m.dropna(subset=[y])
        full = smf.ols(f"{y} ~ {terms}", g).fit()
        table = anova_lm(full, typ=2)
        eff = {}
        for t in (3, 8, 26):
            k = f"C(temp, Treatment(18))[T.{float(t)}]"
            eff[t] = [round(float(v), 3) for v in (full.params[k], *full.conf_int().loc[k])]
        out[y] = {"n": int(len(g)), "r2": round(full.rsquared, 3),
                  "temp_p": float(table["PR(>F)"].iloc[0]), "vs_18C": eff,
                  "wild_vs_lab": [round(float(v), 3) for v in (full.params["origin[T.wild]"],
                                                             *full.conf_int().loc["origin[T.wild]"])],
                  "temp_p_ignoring_everything_else": float(anova_lm(smf.ols(f"{y} ~ C(temp)", g).fit())["PR(>F)"].iloc[0]),
                  "stage_only_r2": round(smf.ols(f"{y} ~ C(stage)", g).fit().rsquared, 3)}
        lab = g[(g.origin == "lab") & (g.rearing_temperature == "18")]
        fit = smf.ols(f"{y} ~ C(temp, Treatment(18)) + C(stage) + C(year)", lab).fit()
        out[y]["lab_18_only_temp_p"] = float(anova_lm(fit, typ=2)["PR(>F)"].iloc[0])
        out[y]["lab_18_only_vs_18C"] = {t: [round(float(v), 3) for v in (
            fit.params[f"C(temp, Treatment(18))[T.{float(t)}]"],
            *fit.conf_int().loc[f"C(temp, Treatment(18))[T.{float(t)}]"])] for t in (8, 26)}
    return out


def prediction(d):
    k = d[d.temp.notna()].dropna(subset=["survived"])
    num, cat = ["temp", "stage"], ["diet", "origin"]
    onehot = OneHotEncoder(handle_unknown="ignore")

    def model(steps, clf):
        return make_pipeline(ColumnTransformer([("num", steps, num), ("cat", onehot, cat)]), clf)

    models = {
        "random_forest": model("passthrough", RandomForestClassifier(100, random_state=42)),
        "logistic_straight_line": model(StandardScaler(), LogisticRegression(max_iter=2000)),
        "logistic_curved": model(make_pipeline(PolynomialFeatures(2, include_bias=False), StandardScaler()),
                                 LogisticRegression(max_iter=2000)),
        "logistic_one_effect_per_tank": make_pipeline(
            ColumnTransformer([("cat", onehot, num + cat)]), LogisticRegression(max_iter=2000)),
    }
    folds = RepeatedStratifiedKFold(n_splits=5, n_repeats=10, random_state=0)
    x, y = k[num + cat], k.survived
    out = {"n": int(len(k)), "distinct_input_combinations": int(len(x.drop_duplicates()))}
    for name, m in models.items():
        cv = cross_val_score(m, x, y, cv=folds, scoring="roc_auc")
        across = {}
        for a, b in ((2021, 2022), (2022, 2021)):
            tr, te = k.year == a, k.year == b
            m.fit(x[tr], y[tr])
            across[f"train {a}, test {b}"] = round(roc_auc_score(y[te], m.predict_proba(x[te])[:, 1]), 3)
        out[name] = {"auc": round(cv.mean(), 3), "sd_across_folds": round(cv.std(), 3), **across}
    return out


def main():
    d = load(sys.argv[1] if len(sys.argv) > 1 else URL)
    fixed = d[d.temp.notna()]
    lab18 = fixed[(fixed.origin == "lab") & (fixed.rearing_temperature == "18")]
    known = fixed.dropna(subset=["survived"])
    out = {
        "counts": {
            "all_larvae": len(d), "ambient_tank": int(d.temp.isna().sum()),
            "fixed_temperature": len(fixed), "unknown_outcome": int(fixed.survived.isna().sum()),
            "known_outcome": len(known), "alive_without_molting": int(fixed.still_alive.sum()),
        },
        "ambient_tank": rate(d[d.temp.isna()].survived),
        "all_by_temp": {t: rate(known[known.temp == t].survived) for t in TEMPS},
        "lab_vs_wild_stage_4": lab_vs_wild(d),
        "lab_by_stage_and_temp": {
            s: {t: rate(lab18[(lab18.stage == s) & (lab18.temp == t)].survived) for t in TEMPS} for s in range(1, 6)},
        "lab_by_year": {
            y: {t: rate(lab18[(lab18.year == y) & (lab18.temp == t)].survived) for t in TEMPS} for y in (2021, 2022)},
        "lab_median_days_to_molt": {
            s: {t: (lambda g: {"n": int(g.count()), "median": None if g.count() == 0 else float(g.median())})(
                lab18[(lab18.stage == s) & (lab18.temp == t)].time_until_molt) for t in (8, 18, 26)}
            for s in range(1, 6)},
        "size": size_model(d),
        "prediction": prediction(d),
    }
    with open("numbers.json", "w") as f:
        json.dump(out, f, indent=1)
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
