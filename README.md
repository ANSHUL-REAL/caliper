# Caliper

**Dumroo 2026 · Problem 3 · Anshul**

[Open the live project](https://caliper-anshul.vercel.app) · [Watch the 53-second demo](Caliper-Anshul.mp4) · [Read the one-page proposal and AI log](Caliper-Design.pdf)

**66 people** qualified on the official synthetic data. The result stayed the same after date shifting. The blind test shows why matching totals can hide a different set of people.

### In the browser

The Vercel deployment serves a separate static bundle. The private repository is not a deployment directory. No setup is needed to explore the live site. **Study** and **Data quality** show the official import report and saved verification. **Build a search** uses 2,160 fictional practice patients generated from the vocabulary and study rules in the browser. The same Python importer, SQLite queries, verification and privacy checks run on the practice data. The practice counts are for exploring the rules only. For example, set the threshold to 6.5, inspect the SQL, save the search, then load it again. The official result stays separate. Receipts identify practice runs to avoid comparing counts across datasets.

To recompute a custom question against the original dataset, use **Optional ZIP import**. Keep the tab open. The full import can take several minutes on desktop. The worker runs Python and SQLite locally via Pyodide 0.27.7. Reloading restores the cleaned SQLite store, search filters and disclosure groups from browser storage on this device. The original ZIP and import key are never saved there. Clear saved study removes the local workspace. Storage can be evicted by the browser. Avoid shared computers and private browsing. Different sites and browser profiles do not share storage. Only use the supplied synthetic data. The browser is a demo environment controlled by the visitor. Use the local service below for a persistent release history.

### What to inspect

| Question | Evidence |
| --- | --- |
| Who qualifies? | Study result, two membership checks and the eligibility simulator |
| Where did the rows go? | Data quality reconciles 1,891,032 inputs, 1,766,339 kept and 124,693 removals |
| Can two large counts reveal one person? | Privacy slider and the two- and three-query tests |
| How did the search work? | Inspect the database query to see the SQL template and separate parameters |
| Can I reproduce it? | Save and reload a query, then run the source audit locally |


Caliper imports four clinical CSVs into a local SQLite store. The browser can query distinct patient counts, inspect the validation ledger, save a query receipt, and run verification fixtures.

## Start the workbench

Extract this submission and open a terminal in the extracted folder. Install Python 3.11 or later. The app uses only its standard library.

```powershell
python caliper.py --data data/coherent-clinical-data-csv.zip --shift-dates --serve
```

For an unzipped dataset, use this single command with your own folder path.

```powershell
python caliper.py --data "C:/path/to/coherent-clinical-data-csv" --shift-dates --serve
```

Wait for the import to finish. Open [http://127.0.0.1:8765](http://127.0.0.1:8765). Replace the ZIP path with any folder that contains patients.csv, conditions.csv, medications.csv and observations.csv. Use `--database data/other.sqlite` to retain a separate store. Use `python caliper.py --serve` to reopen an existing store and `python checks.py` to run verification without the dataset.

The official archive is available through the [Dumroo Problem 3 brief](Dumroo-Hackathon-3-Clinical-Data-Platform.pdf). Data source is MITRE's Coherent Data Set, licensed CC BY 4.0. Caliper selects, validates, normalizes and pseudonymizes records. Use the supplied synthetic data and synthetic test variants. Leave the archive, the database and the local ID key out of the submission.

## Demo for judges

Begin with **Choose Compare the groups**. Two synthetic queries each count eleven people. Choose a prediction and use **See the swap** to explore the difference. Then show the 66-patient study result. Click **Verify study** to recompute the fixed Dumroo cohort independently in SQL and Python against a single SQLite snapshot. In **Would this person count?**, switch from Later day to Same day. Both examples have an HbA1c of 6.1%, so the slide from included to excluded isolates the calendar-day rule. Try Exactly 5.7% and Underage at dose next. Move the sliders to combine changes. The nearest qualifying example adjusts only the fields outside the study limits, using one-day and 0.1 percentage point steps. These are synthetic examples of research eligibility. Each replay builds an isolated synthetic fixture and executes the production importer and query twice, with and without date shifting. The totals include 10 qualifying control patients so both possible results clear the ordinary release threshold.

In **Build a search**, run a custom cohort. Use **Load saved query** to load a Caliper JSON export and compare the saved and recomputed counts. Equal counts alone do not establish dataset identity. The query method shows the rules the server applied and how it released or withheld the result. In **Data quality**, select a file to see how many records were kept and why others were set aside. Expand the cleaning details to inspect conversions. In **Safety tests**, choose a scenario to see its result from a fresh run of the synthetic test suite. Choose **Run all 12 tests** for the full report.

## Try a new research question

The default preset answers the exact Dumroo question. Change or clear fields to test another cohort. A blank minimum age or threshold removes that filter. A lab threshold always uses a strict greater-than comparison in the canonical unit. Later-day timing requires a medication and a lab. Use **Save study rules** for the original study or **Save this query** for the latest custom result.

The local API accepts JSON via `POST /api/cohort` with optional `diagnosis`, `drug`, `lab`, `threshold`, `age` and `timing` fields. Timing accepts `any` or `after`. Diagnosis and lab use their codes. Combine filters with AND. The response reports a withheld count as JSON null. `GET /api/overview` returns row reconciliation and transformation totals. `GET /api/verify-study` cross-checks the official study over the active clean store. `GET /api/checks` runs the synthetic validation suite. `GET /api/replay/<case>` runs one of four fixed teaching fixtures.

## Privacy and scope

The app uses only the local synthetic store. A shared SQLite release history starts with the official study. Each permitted query splits the population into groups with identical inclusion histories. If a split creates a group of one through nine people, the server withholds the new result. SQLite serializes decisions across processes. The groups survive restarts of the same database. Stop the server before rebuilding. An offline rebuild of the same store retains groups when the key and set of people are unchanged. A new population or key starts a separate history. Keep the database, audit and key local. Separate exports require coordinated disclosure review. The blind test and rule replays use isolated, fixed examples. Their two highlighted examples are illustrative, never records from the active store.

## Implementation references

We reviewed [OHDSI Atlas](https://github.com/OHDSI/Atlas), [CohortDiagnostics](https://github.com/OHDSI/CohortDiagnostics) and [DataQualityDashboard](https://github.com/OHDSI/DataQualityDashboard) for research workflows. The restrained motion and scientific storytelling were informed by [Daylight](https://basement.studio/showcase/daylight-simplicity-in-motion) and [Alpine Bio](https://www.commarts.com/webpicks/alpine-bio). The hero adapts the interaction from the supplied Cycloto Edge Blur Marquee Hero using native Canvas 2D. Twelve AI-generated lab illustrations are served locally for decoration. The clinical analysis uses only the supplied CSVs and synthetic tests. Drag each row or pause motion. After the blind test, choose See the swap to inspect the twelve synthetic cases. Local Bricolage Grotesque and Manrope fonts are bundled with their licenses.

## Testing and transformation rules

Run `python checks.py` for the 17 study, privacy, replay and comparison checks. Run `python -m unittest -v test_judge` for eight integration tests covering replacement input folders, concurrency, stable IDs, date shifting, rollback and label safety.

The ledger records source records read, kept and removed. Rejection reasons are mutually exclusive. Transformation counters can overlap, including later duplicate removals. Each audit row uses the starting physical line number and a reason. Blank lines and invalid field counts are recorded. The first valid patient row wins. Optional end dates stay empty. Normalized events matching every stored field collapse to one event because the API counts distinct people. Names, addresses, encounter identifiers, payment details and free text are discarded. Duplicate clinical events and stop dates before start are excluded.

The vocabulary covers the supplied medication codes and numeric labs. Select a generic ingredient in the medication box. Unmapped drugs are quarantined except for descriptions containing the metformin ingredient. For unseen lab codes the first recognized unit sets the unit for that import. Unknown units are quarantined. For 10834-0 multiply g/dL by ten to obtain g/L. Treat [iU]/L as equivalent to U/L for the supplied enzyme tests. Reject unadjusted mL/min when the test requires body surface area normalization. Non-numeric observations are outside this numeric study. Age uses source calendar birthdays before shifting. Each patient has one stable keyed pseudonym and, when requested, one consistent day offset.

## Independent source audit

After importing the official data, run the following against the extracted original folder with the same database and key.

```powershell
python audit_source.py --data "C:/path/to/coherent-clinical-data-csv"
```

This additional local check reads the source files directly, identifies metformin by description and computes calendar age independently. It compares membership with the database without printing IDs. It is specific to the supplied synthetic files. Invalid or unfamiliar inputs may require separate clinical mapping review. Both this check and the in-app verification can withhold results.

## Submission materials

- [Design, limitations and AI log](Caliper-Design.pdf)
- [Narrated demo with captions, 53 seconds](Caliper-Anshul.mp4) | [Subtitle transcript](Caliper-Anshul.srt)


### Browser regression test

The optional browser test needs Chrome and the Python Playwright package. Run `python -m pip install playwright` followed by `python test_live.py` to exercise the public demo at desktop and mobile widths without using an input file. The local pipeline has no third-party dependencies.
