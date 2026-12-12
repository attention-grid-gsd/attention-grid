# Setup guide: GitHub + Supabase + Vercel (~20 min, $0)

*For the Attention Grid MVP. Do the steps in order. Nothing here costs money.*

## Before you start: who does what

**Annie owns the project long-term; Mo sets up most of it today so he isn't a blocker later.**

| Step | Who |
|---|---|
| 1. GitHub **organization** (Annie = Owner) + **public** repo inside it | Mo (or Mo's Chrome Claude) |
| 2. Supabase org + project + schema + admin password, invite Annie as **Owner** | Mo (or Mo's Chrome Claude; **Mo types the admin password himself**) |
| 3. Push the code | Mo |
| 4. **Vercel**: sign up with *her own* GitHub login, import the repo, add 2 variables, deploy | **Annie** (~5 min) |

Why this split:
- Vercel's free (Hobby) plan has **exactly one owner**, so Annie creates it.
- The repo lives in a **GitHub organization** where Annie is an Owner, so her Vercel can connect to it and she has full control without Mo. (On Mo's personal account, Annie's Vercel couldn't connect.)
- The repo is **public**: Vercel's free plan can't deploy *private* org repos. The repo holds only code and the small MVP image set, with no secrets. The database key in the code is public by design; the admin password is stored hashed in the database.

**Student or Harvard deals:** none that matter. Vercel and Supabase have no student plan; their free tiers cover ~50 visitors for a week. The GitHub Student Developer Pack gives free GitHub Pro (optional).

---

## Step 1: GitHub (Mo, ~3 min)

1. github.com → **+** → **New organization** → Free → name e.g. `attention-grid-hbs`.
2. Organization → People → **Invite** Annie → role **Owner** (later: Yasmine, Yolanda, Leah as members).
3. In the org: **New repository** → `attention-grid` → **Public** → don't add a README (the code comes with one).

## Step 2: Supabase, the database (Mo, ~8 min)

1. Go to supabase.com → **Start your project** → sign in with GitHub.
2. **New organization:** name "Attention Grid", plan **Free**.
3. **New project:** name `attention-grid`, database password **generated and saved in your password manager**, region **East US (North Virginia)**. Wait about 2 minutes for it to start.
4. **Create the tables:** left sidebar → **SQL Editor** → New query → paste all of `supabase/schema.sql` (in the code zip Claude sends) → **Run**. You should see "Success. No rows returned".
5. **Set the admin password:** in a new SQL query, run (replace the text in quotes):
   ```sql
   select public.set_admin_password('choose-a-strong-password');
   ```
   Share this password with teammates privately (not in docs or chat). It unlocks `/admin` on the website.
6. **Get the two values the website needs:** Project Settings (gear icon) → **API Keys** (or "Data API"):
   - **Project URL**, like `https://abcdxyz.supabase.co`
   - **Publishable key** (`sb_publishable_…`). Older projects call it the **anon public** key. Either works.
   - ⚠️ **Never** share or use the **secret** / `service_role` key.
7. **Invite the team:** Organization settings → Team → Invite **Annie as Owner**; Yasmine, Yolanda, Leah as Developer.

> Note: free Supabase projects **pause after 7 days with no activity**. If that happens, open the dashboard and click **Restore**. Data is kept.

## Step 3: Put the code on GitHub (Mo, ~3 min)

1. Unzip `attention-grid.zip` from Claude.
2. Upload it: either drag the files into the empty repo on github.com ("uploading an existing file"), or from a terminal:
   ```bash
   cd attention-grid
   git init && git add . && git commit -m "MVP"
   git branch -M main
   git remote add origin https://github.com/<org>/attention-grid.git
   git push -u origin main
   ```

## Step 4: Vercel, the website (Annie, ~5 min)

1. Go to vercel.com → **Sign up → Hobby** → continue with **Annie's own GitHub**.
2. **Add New → Project → Import Git Repository** → if the org isn't listed, click "Adjust GitHub App Permissions" and grant access to the `attention-grid-hbs` org → import `attention-grid`.
3. Framework preset: **Vite** (detected automatically). Build command `npm run build`, output folder `dist`. Leave both as they are.
4. **Environment Variables**: add two:
   | Name | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | the Project URL from step 2.6 |
   | `VITE_SUPABASE_ANON_KEY` | the publishable / anon key from step 2.6 |
5. **Deploy.** After about a minute you get a URL like `attention-grid-xyz.vercel.app`. That's the live site.
6. If you add or change environment variables later: Deployments → ⋯ → **Redeploy** (they're baked in at build time).

## Step 5: Check it works (~3 min)

1. Open `https://<your-url>/?test=1` on a laptop, enter a name, play for about 1 minute, click **End**.
2. Scan the QR code with your phone; the results page should load.
3. In Supabase → **Table Editor** → `sessions`, `exposures` and `attention_events` should have rows.
4. Open `https://<your-url>/admin`, log in with the admin password, change a setting, save, and start a new session to see the change.
5. Open `https://<your-url>/all?test=1` for the group view, including test sessions.

## What to send Claude

- ✅ **Nothing is strictly required.** If the site shows "local mode" or nothing is saved, double-check the two Vercel variables and redeploy.
- Optional: paste the **Project URL + publishable/anon key** into the chat if you want Claude to put them into the code as a fallback. Both are public by design.
- Never paste: the database password, the `service_role`/secret key, or the admin password.

## Where things live

| Thing | Where |
|---|---|
| Live site | `https://<project>.vercel.app` (`/`, `/r/<id>`, `/all`, `/admin`) |
| Code | GitHub `attention-grid` (every push to `main` goes live; other branches get preview links) |
| Data | Supabase → Table Editor (`sessions`, `exposures`, `attention_events`, `images`, `config`); CSV export button on `/admin` |
| Settings | `/admin` on the live site (password-protected) |
| Plan & docs | Claude project "Quantitative Aesthetics final project" + `README.md` in the repo |
