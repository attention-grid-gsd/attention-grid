# Handover: steering the Attention Grid project

Hi Annie, this is everything you need to take over the project from Mo after today. Reading time is about 5 minutes and setup about 20.

## 1. What the project is
A website and art piece about attention. Visitors see a grid of 18 images (historic art, modern art, news front pages, ads). Whatever they don't hover over (and later, look at) fades and gets replaced; what they attend to stays, and the longer they look, the longer it lingers. At the end they get a personal result via QR code, and every session feeds a shared dataset. The full plan, with every decision so far, is in **PLAN.md** in the Claude project *"Quantitative Aesthetics final project"*.

## 2. Who does what from here
| Person | Role |
|---|---|
| **Annie** | Project owner: owns the accounts, keeps the site running, decides what changes next |
| **Yasmine** | Joins the next phase *(check with Mo: co-lead or owner? PLAN.md currently lists her as owner)* |
| **Yolanda** | Eye-gaze tracking (Phase 2): adds a webcam input alongside the mouse |
| **Leah** | Final report and presentation |

## 3. Accounts you need (all free)
1. **GitHub:** you are an Owner of the GitHub organization that holds the public repo `attention-grid`. Add Yasmine, Yolanda and Leah as members.
2. **Vercel (Hobby):** you are the only owner (the free plan allows one). The site redeploys automatically whenever anyone pushes to `main`.
3. **Supabase:** you're an Owner in the "Attention Grid" organization. This is where all visitor data lives.
4. **Claude:** ask Mo to add you to the Claude project *"Quantitative Aesthetics final project"* so you can see PLAN.md, SETUP.md and this file, and keep working with Claude there.
5. **Admin password** for `/admin`: Mo gives it to you privately. You can change it in Supabase → SQL Editor: `select public.set_admin_password('new-password');`

Step-by-step setup is in **SETUP.md**.

## 4. Everyday steering, without code
| You want to… | Do this |
|---|---|
| Change fade speed, grace period, linger multiplier, grid size, category mix, session length… | `https://<site>/admin` → log in → change → **Save**. New sessions use the new settings; every session stores the settings it ran with. |
| Try a setting without changing it for everyone | Add URL parameters, e.g. `/?fade=200&grace=500&test=1` |
| Run a pilot without polluting the data | Add `?test=1` to the URL. Those sessions are excluded from `/all` and marked in the data. |
| See the group results | `https://<site>/all` (add `?test=1` to include test sessions) |
| Get the raw data for analysis (Leah, Yasmine) | `/admin` → **Download data (CSV)**, or Supabase → Table Editor → export |
| Keep the database awake | Supabase pauses free projects after 7 quiet days. Click **Restore** in the dashboard if it does. |

## 5. Making changes to the code
- **Easiest:** open Claude (Claude Code, or Cowork with your laptop linked), point it at the repo, describe the change, review it, and push to `main`. Vercel redeploys in about a minute.
- **Safer for big changes:** push to a new branch. Vercel gives it its own preview link; merge to `main` when happy.
- **Swapping or adding images:** the images live in `public/tiles/<category>/` and are listed in `public/tiles/manifest.json`. Replace both, push, then on `/admin` click **Sync image catalog** so the database knows the image details.
- **Adding a category** (e.g. "other non-art"): add tiles plus manifest entries with the new `subcategory`, then give it a share on `/admin`.
- Model tips: **Sonnet** for everyday code changes, **Opus** for tricky bugs or analysis design, **Haiku** for labeling lots of images.

## 6. How the code is organized (for Yolanda and anyone coding)
```
src/attention/mouse.js   ← the input. Gaze tracking = add gaze.js with the same interface
src/grid.js              ← tile behavior (grace → attended → linger → fade → replace)
src/sampler.js           ← which image comes next (random now; RankNet later)
src/logger.js            ← sends sessions/exposures/attention intervals to Supabase
src/results.js           ← personal results (end screen + /r/<id> phone page)
supabase/schema.sql      ← database tables, access rules, admin functions
```

## 7. What's next after the MVP
1. Swap the MVP tile set for the full image pool (about 200 per category).
2. Yolanda: gaze input (WebGazer) plus a calibration screen.
3. Run the live week; keep `?test=1` for anything that isn't a real visitor.
4. Leah and Yasmine: analysis notebook (metrics list in PLAN.md §5) → report and presentation.

Questions on decisions: PLAN.md. Questions on setup: SETUP.md. For anything else, ask Claude in the project.
