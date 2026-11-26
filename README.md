# Jhontu-pilot: local job-application form filler

This tool fills job application forms from your `profile.yaml`. It makes no LLM or API calls, so it costs nothing to run. It **never clicks Submit**. You review the page and submit it yourself.

It comes in two forms that share the same matching code (`extension/core/`):

- **Chrome extension (recommended):** runs in **your normal Chrome, in your existing tabs, with your existing logins**.
- **Node + Playwright tool (`node filler.js`):** opens a separate Chrome window with its own profile. See [Node tool](#node-tool) below.

## Chrome extension

### Install (once)
1. Copy `profile.example.yaml` to `profile.yaml` and fill in your details (`profile.yaml` is git-ignored, so your personal data stays local). Then, in this folder, run:
   ```bash
   npm i
   npm run ext
   ```
   This copies `profile.yaml`, `mappings.yaml`, `search.yaml` and your two resumes into `extension/`.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked** and choose the `extension` folder.
3. Pin the toolbar icon for quick access. The popup opens when you click it and closes when you return to the page.

### Search and apply

**Find jobs** searches the job sites you tick in the popup: LinkedIn, Naukri, Instahyre, Wellfound, Indeed, Cutshort, Hirist, Uplers, and Google Search. Google searches company career pages on Greenhouse, Lever, Ashby, Workable and SmartRecruiters; with the **International** location it looks worldwide for remote roles open to India. The search runs in one background tab inside a **Jhontu-pilot** tab group and works through one site at a time, in that order. Each run checks up to 40 results pages; each site gets a share of them (LinkedIn and Naukri the largest) and is left early when it needs sign-in or its last three searches add no new jobs. Use the site filter in the job list to see matches from one source. You can stop earlier and keep the results. Search progress reports sites that require sign-in or return unreadable listings.

Select any combination of **Remote**, **Kolkata**, **Other Indian cities** and **International**. Other Indian cities uses the cities in `search.yaml` (currently Bengaluru, Hyderabad and Pune). International searches look for listings with evidence of worldwide hiring or an international role open to people in India. You can also narrow the results by role, work mode and posting date. Today begins at local midnight. The 3-day and 7-day windows include today.

Experience bands use the minimum years requested by the employer. A listing asking for 2–5 years falls in **2–4**, while a minimum of 4 belongs in **4–6**. Listings without a readable requirement are skipped when a numeric range is selected. **Any** includes them.

**Open job list** shows matches for the latest search in discovery order, with progress while it runs. You can stop the search and keep the matches so far. The applied and skipped tabs remember your earlier decisions when a listing matches again.

Click **Open listing**, open the application yourself, then click the toolbar icon and **Fill this form**. Expected salary uses the listing’s location and work mode. If the extension cannot identify the job’s salary region, it leaves that field for you to complete. Review highlighted fields, advance any steps yourself and submit on the job site. Mark the listing **I applied** to update your counts.

After changing the YAML files or resumes, run `npm run ext` and reload Jhontu-pilot on `chrome://extensions`.

---

## Node tool

The original Playwright version. It runs a separate Chrome window, so you have to log in to LinkedIn and Naukri inside it once.

### Setup

```bash
npm i
npx playwright install chrome   # skip this if Google Chrome is already installed
```

1. Put your two resumes at `./Sambit_Maity_FullStack.pdf` and `./Sambit_Maity_Backend.pdf` (already there), or change the paths under `resume:` in `profile.yaml`. The backend resume is used when the job title contains backend, laravel, php or node; otherwise the full-stack one is used.
2. Fill the remaining `TODO`s in `profile.yaml` (gender, pincode). A field whose value contains `TODO` (including `TODO-per-job`) is left empty and outlined in red. That's how *why this company* and *cover letter* stay for you to write for each job.

### Run

```bash
node filler.js
```

A Chrome window opens. It uses the profile in `./browser-profile`, so logins to LinkedIn, Naukri and other sites carry over between runs.

### Control panel
Every page in that window shows a small **Jhontu-pilot** panel in the bottom-right corner:

- **This page:** Fill · Kolkata/remote, Fill · other state and Re-scan.
- **Job queue:** Search, Next job, Continue, Applied and Skip.
- **Status:** the current job with the expected CTC it will use, queue counts, and a live log of what was filled or skipped.
- **Dot:** green means ready; yellow means working (buttons are disabled until it finishes).
- **Layout:** drag the header to move the panel, `–` minimises it to a small **JP** button, and `≡` shows or hides the log. The position is remembered.
- **Shortcuts:** Alt+F fill, Alt+O fill (other state), Alt+R re-scan, Alt+N next job, Alt+E continue.

The panel and the terminal run the same commands; use whichever you prefer. In the terminal, type:

| cmd | what it does |
|-----|--------------|
| `f` | Fills the form in the active tab, including forms inside iframes (Greenhouse, Lever and Workday embeds). Expected CTC = `job.expected_ctc.kolkata_or_remote`. |
| `fo` | Same as `f`, but expected CTC = `job.expected_ctc.other_state` (for jobs in other states). |
| `r` | Scans again and fills only the fields that are still empty, using the same CTC as your last `f` / `fo`. Use it after you click Next on a multi-step form. |
| `s` | Searches LinkedIn and Naukri with the settings in `search.yaml` and adds new jobs to `jobs.json`. `s linkedin` or `s naukri` searches one site. |
| `n` | Opens the next job in the queue. On LinkedIn it clicks **Easy Apply**, fills each step, clicks Next/Review, and **stops before Submit**. |
| `e` | Continues Easy Apply after you've filled the red fields it stopped on. |
| `a` / `x` | Marks the current job as applied / skipped. |
| `l` | Shows queue counts (new / opened / applied / skipped / filtered). |
| `q` | Quits. |

## Job finder + Easy Apply helper

1. Run `node filler.js` and log in to LinkedIn and Naukri in that window. You only need to do this once; the logins are saved.
2. Edit `search.yaml` with your keywords, locations, how recent the jobs should be, and words or companies to exclude.
3. Type `s`. It reads the search result pages slowly, with random pauses, and only adds jobs it hasn't seen before. Jobs removed by your filters are kept in `jobs.json` with a `filterReason`, so they won't come back.
4. Type `n`:
   - **LinkedIn:** it clicks Easy Apply and goes through the popup step by step. It fills each step with your profile and clicks Next or Review, and it stops when:
     - a **required field is still empty** (it's outlined in red). Answer it, then type `e`.
     - **LinkedIn shows an error** for a field. Fix it, then type `e`.
     - it reaches **"Submit application"**. Review the application, **click Submit yourself**, then type `a`.

     If the job has a plain **Apply** button (it applies on the company's website), click it yourself and type `f` on the form that opens.
   - **Naukri:** it opens the job page. Read it and click Apply yourself; Naukri applies **instantly** with your Naukri profile. If it asks you questions, type `f` to fill them.
   - **Expected CTC** for queued jobs is chosen from the job's location: Kolkata or remote uses `kolkata_or_remote`; anywhere else uses `other_state`. The terminal prints which one it used.
5. Type `n` for the next job. A job that shows as "Application sent" is marked applied automatically. Otherwise use `a` or `x`.

The helper only clicks **Easy Apply**, **Next** and **Review**. It never clicks a button whose text contains *submit*, *send*, *apply now* or *done*.

> ⚠️ LinkedIn and Naukri don't allow automation in their terms of use. This tool keeps you in control of every submission and searches at a slow pace, but use it in moderation, e.g. a few dozen jobs a day.

When a fill finishes:
- Filled fields have a **green** outline. Visible fields that are still empty have a **red** outline.
- The terminal prints each field with what happened to it, plus counts: filled / already had value / skipped / unmatched / still empty.
- Fields the tool could not match are added to `unmatched.json` with the page URL (no duplicates).

`profile.yaml` and `mappings.yaml` are reloaded on every `f` or `r`, so you can edit them without restarting.

## How matching works

- **detect.js** finds every input, textarea, select, radio group, checkbox, file input and custom combobox (react-select, Workday) in every frame. For each one it builds a descriptor from the `<label>`, `aria-label` / `aria-labelledby`, placeholder, `name`, `id` and, if there's no label, the nearest text before it.
- **match.js** compares the descriptor to `mappings.yaml` as whole-word, case-insensitive matches. The longest keyword wins. If two keys tie, the field is skipped. Label text is tried first; `name`, `id` and placeholder are used only if the label doesn't match. Descriptors that contain an `_ignore` word (referrer, emergency contact, pronunciation…) are never filled. A `_skip` phrase wins over normal keywords and leaves the field for you. It's used for US/UK or "country you're applying to" work authorisation, EEO questions and interview-recording consent, so your India answers aren't used for them.
- **jobs.js** runs the searches and keeps the queue; **easyapply.js** steps through the LinkedIn popup.
- **fill.js** fills one control:
  - **Text fields** use `fill()`, then fire input, change and blur events so React-based forms register the value.
  - **Number inputs** get only the number from your value. If the value has no number ("Immediate"), the `_days` / `_years` version of that key is used instead, e.g. `notice_period_days`.
  - **Dates** in the profile can be `dd/mm/yyyy`, `yyyy-mm-dd` or `mm/yyyy`. They're converted for date and month inputs, and for text boxes whose placeholder shows a format such as MM/DD/YYYY.
  - **CTC** is in rupees in the profile. A box that says LPA or lakhs gets it in lakhs (720000 → 7.2); a monthly box gets it divided by 12.
  - **Skill years:** "How many years of experience with *X*" is answered from `skills.years`. A skill that isn't listed there is left red and logged to `unmatched.json`, so it's never answered with your total experience. Yes/No "experience with *X*?" questions become Yes when the years are above 0.
  - **Phone fields** get `personal.phone_local` when there's a country-code picker next to them.
  - **Selects, radios and comboboxes** pick the closest option: an exact match first, then "contains", then a strict similarity score. Numbers are matched to ranges, so 3 years picks "3-5 years". `true`/`false` become Yes/No. If nothing matches, the tool tries the alternatives you list in `option_aliases`, e.g. "B.Tech CSE" → "Bachelor's Degree".
  - **Custom dropdowns** are clicked, your value is typed and the best visible option is chosen. If nothing fits, the dropdown is closed and left empty.
  - **File inputs** whose label mentions resume or CV get `resume.backend` or `resume.default`, depending on the job title. All other uploads are ignored.
  - Fields that already have a value (browser autofill, LinkedIn import) are **never overwritten**.

## Extending

Open `unmatched.json`, copy a descriptor into `mappings.yaml` under the right profile key (or add a new key to both files), and run `f` again. For dropdown options worded differently from your value, add the wording under `option_aliases` in `profile.yaml`.

## Tested on

- Greenhouse: `job-boards.greenhouse.io` (direct) and `boards.greenhouse.io/embed/job_app` (inside an iframe)
- Lever: `jobs.lever.co/.../apply`

Workday comboboxes are best-effort and have not been tested against a live tenant.
