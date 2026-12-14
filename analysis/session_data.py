"""First look at the real session data (the /admin CSV export).

Reads analysis/data/{sessions,exposures,attention_events}.csv (git-ignored: the export holds
first names, which this script never prints or plots). Writes figures 19-22 and 30 (within each category) and
analysis/out/session_stats.json, and prints the numbers quoted in the report.

    uv run -q --with pandas --with matplotlib --with pillow python analysis/session_data.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, r"C:\Harvard GSD Hard Drive Copy\00 YB Design Kit\python")
import yb_style  # noqa: E402
import matplotlib  # noqa: E402
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "analysis" / "data"
FIG = ROOT / "analysis" / "figures"
OUT = ROOT / "analysis" / "out"
yb_style.use("mono", "white")
FG = yb_style.fg
SUBS = ["art_historic", "art_modern", "news", "ads"]
LABEL = {"art_historic": "historic art", "art_modern": "modern art", "news": "news", "ads": "ads"}
SHADE = {"art_historic": 1.0, "art_modern": 0.6, "news": 0.35, "ads": 0.15}


def save(fig, name):
    FIG.mkdir(parents=True, exist_ok=True)
    fig.savefig(FIG / name, dpi=200)
    plt.close(fig)
    print("  wrote", name)


def load():
    s = pd.read_csv(DATA / "sessions.csv")
    e = pd.read_csv(DATA / "exposures.csv")
    a = pd.read_csv(DATA / "attention_events.csv")
    s = s.drop(columns=[c for c in ("display_name", "user_agent") if c in s])   # never used
    s["started_at"] = pd.to_datetime(s.started_at, utc=True)
    s = s.sort_values("started_at").reset_index(drop=True)
    s["label"] = [f"S{i + 1}" for i in range(len(s))]
    s["person"] = s.participant_key.map({k: f"P{i + 1}" for i, k in enumerate(s.participant_key.unique())})
    s["ended"] = s.end_reason.notna()
    tiles = json.loads((ROOT / "public" / "tiles" / "manifest.json").read_text(encoding="utf-8"))
    zone = {t["id"]: t.get("zone", "visual") for t in tiles}
    e["zone"] = e.image_id.map(zone).fillna("visual")
    e["life"] = e.removed_ms - e.shown_ms
    e["ttfa"] = e.first_attended_ms - e.shown_ms
    e = e.merge(s[["id", "label", "input_mode", "ended", "duration_ms"]], left_on="session_id", right_on="id", suffixes=("", "_s"))
    a = a.merge(s[["id", "label"]], left_on="session_id", right_on="id", suffixes=("", "_s"))
    a["dur"] = a.t_end - a.t_start
    return s, e, a


def per_session(s, e, a):
    rows = []
    for _, r in s.iterrows():
        es, as_ = e[e.session_id == r.id], a[a.session_id == r.id]
        span = max(es.removed_ms.max() if len(es) else 0, as_.t_end.max() if len(as_) else 0) / 1000
        unatt = es[es.total_dwell_ms == 0]
        rows.append(dict(
            label=r.label, person=r.person, input=r.input_mode, ended=bool(r.ended), end_reason=r.end_reason if r.ended else "never ended",
            gaze_error_px=json.loads(r.viewport).get("gaze_error_px"), tile_px=json.loads(r.viewport).get("tile_px"),
            minutes=round(span / 60, 2), shown=len(es), kept=int(es.attended.sum()),
            kept_rate=round(es.attended.mean(), 3) if len(es) else None,
            switches_per_min=round(len(as_) / max(span / 60, 1e-9), 1) if len(as_) else 0,
            unseen_life_s=round(unatt.life.median() / 1000, 2) if len(unatt) else None,
        ))
    return pd.DataFrame(rows)


def main():
    s, e, a = load()
    ps = per_session(s, e, a)
    full = ps[ps.shown >= 90].label.tolist()          # sessions long enough to say anything about
    ef, af = e[e.label.isin(full)], a[a.label.isin(full)]
    print(ps.to_string(index=False))

    stats = {"sessions": len(s), "people": int(s.person.nunique()), "ended": int(s.ended.sum()),
             "exposures": len(e), "attention_events": len(a),
             "events_without_exposure": int((~a.exposure_id.isin(e.id)).sum()),
             "full_sessions": full, "per_session": ps.to_dict("records")}

    # ---- by category and input (full sessions)
    cat = (ef.groupby(["input_mode", "subcategory"])
             .agg(shown=("id", "size"), kept=("attended", "mean"), dwell=("total_dwell_ms", lambda x: x[x > 0].median()))
             .reset_index())
    zone = ef.groupby(["input_mode", "zone"]).agg(shown=("id", "size"), kept=("attended", "mean"),
                                                  dwell=("total_dwell_ms", lambda x: x[x > 0].median())).reset_index()
    print(cat.to_string(index=False)); print(zone.to_string(index=False))
    stats["by_category"] = cat.round(3).to_dict("records"); stats["by_zone"] = zone.round(3).to_dict("records")

    # ---- events: durations, time to first attention, learning
    ev = af.groupby(a.loc[af.index].label.map(dict(zip(s.label, s.input_mode)))).dur.describe(percentiles=[.5]).round(0)
    print(ev)
    stats["event_ms"] = {k: {"n": int(v["count"]), "median": float(v["50%"])} for k, v in ev.iterrows()}
    kept = ef[ef.attended == True]  # noqa: E712
    stats["ttfa_median_s"] = kept.groupby("input_mode").ttfa.median().div(1000).round(2).to_dict()
    stats["rescued_share"] = round(float((ef.n_rescues > 0).mean()), 3)
    stats["rescued_of_kept"] = round(float((kept.n_rescues > 0).mean()), 3)
    thirds = []
    for lab in full:
        x = ef[ef.label == lab]
        cut = np.array_split(np.sort(x.shown_ms.unique()), 3)
        t1 = x[x.shown_ms <= cut[0].max()].attended.mean(); t3 = x[x.shown_ms >= cut[2].min()].attended.mean()
        thirds.append((lab, round(t1, 3), round(t3, 3)))
    stats["kept_rate_first_last_third"] = thirds
    print("ttfa", stats["ttfa_median_s"], "rescued", stats["rescued_share"], stats["rescued_of_kept"]); print(thirds)

    # top images across sessions (dwell)
    top = ef.groupby(["image_id", "subcategory"]).total_dwell_ms.sum().sort_values(ascending=False).head(8)
    stats["top_images"] = [{"image": i, "sub": sc, "dwell_s": round(v / 1000, 1)} for (i, sc), v in top.items()]

    # ---- within each category: which kind of image is kept most (all sessions; kinds with >= 15 appearances)
    from scipy.stats import chi2_contingency
    kinds = json.loads((ROOT / "public" / "cloud" / "kinds.json").read_text(encoding="utf-8"))["kinds"]
    e["kind"] = e.image_id.map(kinds)
    rng = np.random.default_rng(0)
    labs = e.label.unique()
    within = {}
    for sub in SUBS:
        x = e[e.subcategory == sub]
        t = x.groupby("kind").agg(n=("id", "size"), kept=("attended", "sum")).query("n >= 15")
        t["rate"] = t.kept / t.n
        t = t.sort_values("rate", ascending=False)
        x = x[x.kind.isin(t.index)]
        chi = chi2_contingency(pd.crosstab(x.kind, x.attended))
        # 95% interval for each kind's keep rate, resampling whole sessions (appearances within a session are not independent)
        boots = {k: [] for k in t.index}
        by = {l: x[x.label == l] for l in labs}
        for _ in range(1000):
            bs = pd.concat([by[l] for l in rng.choice(labs, len(labs))])
            g = bs.groupby("kind").attended.mean()
            for k in t.index:
                if k in g: boots[k].append(g[k])
        t["lo"] = [np.percentile(boots[k], 2.5) for k in t.index]
        t["hi"] = [np.percentile(boots[k], 97.5) for k in t.index]
        within[sub] = {"overall": round(float(e[e.subcategory == sub].attended.mean()), 3), "chi2_p": round(float(chi.pvalue), 4),
                       "dof": int(chi.dof), "kinds": t.round(3).reset_index().to_dict("records")}
        print(sub, f"p={chi.pvalue:.4f}"); print(t.round(3).to_string())
    stats["within_category"] = within

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "session_stats.json").write_text(json.dumps(stats, indent=1, default=str), encoding="utf-8")

    # ================= figures
    # 19: one row per session
    fig, axes = plt.subplots(1, 3, figsize=(10, 4.2), sharey=True, gridspec_kw={"wspace": 0.08})
    y = np.arange(len(ps))[::-1]
    for ax, col, title in zip(axes, ["minutes", "shown", "kept_rate"], ["minutes on the grid", "images shown", "share of images kept"]):
        for yi, (_, r) in zip(y, ps.iterrows()):
            ax.plot([0, r[col]], [yi, yi], color=FG(0.25), lw=1)
            ax.scatter([r[col]], [yi], s=34, marker="o" if r.input == "mouse" else "D",
                       facecolor=FG(1) if r.ended else "white", edgecolors="black", linewidths=1.2, zorder=3)
        ax.set_title(title, fontsize=9, loc="left"); ax.set_xlim(left=0)
        ax.grid(axis="x", color=FG(0.12), lw=0.6)
    axes[0].set_yticks(y); axes[0].set_yticklabels([f"{r.label} · {r.person}" for _, r in ps.iterrows()], fontsize=8)
    axes[2].scatter([], [], marker="o", facecolor=FG(1), edgecolor=FG(1), label="mouse")
    axes[2].scatter([], [], marker="D", facecolor=FG(1), edgecolor=FG(1), label="gaze")
    axes[2].scatter([], [], marker="o", facecolor="white", edgecolors="black", linewidths=1.2, label="never ended")
    axes[2].legend(fontsize=7.5, loc="lower right")
    save(fig, "19_sessions.png")

    # 20: kept rate and dwell by category, mouse vs gaze
    fig, axes = plt.subplots(1, 2, figsize=(10, 3.6), gridspec_kw={"wspace": 0.3})
    w = 0.38
    for k, mode in enumerate(["mouse", "gaze"]):
        c = cat[cat.input_mode == mode].set_index("subcategory").reindex(SUBS)
        x = np.arange(len(SUBS)) + (k - 0.5) * w
        axes[0].bar(x, c.kept, w, color=FG(1) if mode == "mouse" else "white", edgecolor=FG(1), lw=0.8, label=mode)
        axes[1].bar(x, c.dwell / 1000, w, color=FG(1) if mode == "mouse" else "white", edgecolor=FG(1), lw=0.8, label=mode)
        for xi, n in zip(x, c.shown):
            axes[0].text(xi, 0.002, f"{int(n) if n == n else 0}", ha="center", va="bottom", fontsize=6,
                         color="white" if mode == "mouse" else FG(1), rotation=90)
    for ax, t in zip(axes, ["share of shown images that were kept", "median dwell on kept images (s)"]):
        ax.set_xticks(range(len(SUBS))); ax.set_xticklabels([LABEL[x] for x in SUBS], fontsize=8)
        ax.set_title(t, fontsize=9, loc="left"); ax.grid(axis="y", color=FG(0.12), lw=0.6)
    axes[0].legend(fontsize=7.5)
    save(fig, "20_kept_by_category.png")

    # 21: attention event durations and switching
    fig, axes = plt.subplots(1, 2, figsize=(10, 3.4), gridspec_kw={"wspace": 0.25})
    bins = np.logspace(np.log10(10), np.log10(30000), 36)
    mode_of = dict(zip(s.label, s.input_mode))
    for mode, st in [("mouse", "stepfilled"), ("gaze", "step")]:
        d = af[af.label.map(mode_of) == mode].dur.clip(lower=10)
        axes[0].hist(d, bins=bins, histtype=st, color=FG(1) if mode == "mouse" else None,
                     edgecolor=FG(1), lw=1.2, alpha=0.85 if mode == "mouse" else 1, label=f"{mode} (n={len(d)})")
    axes[0].set_xscale("log"); axes[0].axvline(300, color=FG(0.5), lw=0.8, ls="--")
    axes[0].text(330, axes[0].get_ylim()[1] * 0.97, "300 ms: counts as kept", fontsize=7, color=FG(0.6))
    axes[0].set_title("length of each look at one tile (ms)", fontsize=9, loc="left"); axes[0].legend(fontsize=7.5)
    p = ps[ps.label.isin(full)]
    for _, r in p.iterrows():
        axes[1].scatter(r.switches_per_min, r.kept_rate, s=40, marker="o" if r.input == "mouse" else "D",
                        facecolor=FG(1), edgecolor=FG(1))
        axes[1].annotate(r.label, (r.switches_per_min, r.kept_rate), xytext=(4, 2), textcoords="offset points", fontsize=7)
    axes[1].set_xlabel("tile changes per minute", fontsize=8); axes[1].set_ylabel("share kept", fontsize=8)
    axes[1].set_title("restless vs settled viewing", fontsize=9, loc="left"); axes[1].grid(color=FG(0.12), lw=0.6)
    save(fig, "21_looks_and_switching.png")

    # 22: how long an image stays on the board, kept vs not, by timing setting
    fig, ax = plt.subplots(figsize=(10, 3.2))
    bins = np.linspace(0, 40, 81)
    old = ef[ef.label.isin(ps[ps.unseen_life_s < 3].label)]
    new = ef[~ef.index.isin(old.index)]
    ax.hist((new[new.total_dwell_ms == 0].life / 1000).clip(upper=40), bins=bins, histtype="stepfilled", color=FG(0.25), label="never looked at (grace 2 s + fade 2 s)")
    ax.hist((old[old.total_dwell_ms == 0].life / 1000).clip(upper=40), bins=bins, histtype="step", color=FG(1), lw=1.2, label="never looked at (grace 1 s + fade 1 s)")
    ax.hist((ef[ef.attended == True].life / 1000).clip(upper=40), bins=bins, histtype="stepfilled", color=FG(1), label="kept at least once")  # noqa: E712
    ax.set_yscale("log"); ax.set_xlabel("seconds on the board (clipped at 40)", fontsize=8)
    ax.set_title("how long an image stays", fontsize=9, loc="left"); ax.legend(fontsize=7.5)
    save(fig, "22_time_on_board.png")

    # 30: within each category, keep rate by kind (session-bootstrap 95% intervals)
    fig, axes = plt.subplots(2, 2, figsize=(10, 7.6), gridspec_kw={"wspace": 0.75, "hspace": 0.35})
    axes = axes.ravel()
    name = {"art_historic": "historic art: medium", "art_modern": "modern art: style", "news": "news: lead subject (CLIP)", "ads": "ads: product"}
    for ax, sub in zip(axes, SUBS):
        w = within[sub]; ks = w["kinds"][::-1]
        y = np.arange(len(ks))
        for yi, k in zip(y, ks):
            ax.plot([k["lo"], k["hi"]], [yi, yi], color=FG(0.35), lw=1.2)
            ax.scatter([k["rate"]], [yi], s=22, color=FG(1), zorder=3)
        ax.axvline(w["overall"], color=FG(0.5), lw=0.8, ls="--")
        ax.set_yticks(y); ax.set_yticklabels([f"{k['kind']} ({k['n']})" for k in ks], fontsize=7)
        ax.set_xlim(0, 0.6); ax.tick_params(axis="x", labelsize=7)
        ax.set_title(f"{name[sub]}\nχ² p = {w['chi2_p']:.3f}", fontsize=8, loc="left")
        ax.grid(axis="x", color=FG(0.12), lw=0.6)
    for ax in axes[2:]: ax.set_xlabel("share kept (dot) · 95% interval over sessions · dashed: whole category", fontsize=7)
    save(fig, "30_within_category.png")


if __name__ == "__main__":
    main()
