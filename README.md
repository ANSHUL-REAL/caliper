# Caliper

A clinical data workbench for building patient groups, explaining how they were counted, and sharing aggregate results safely.

**Dumroo Hackathon 2026 · Problem 3 · Mini Clinical Data Platform**

[Open Caliper](https://caliper-anshul.vercel.app/) · [Watch the 70-second demo](https://drive.google.com/file/d/1tnbmmYwaaWh6wIQM8T93fVw9Aj0lpFGt/view) · [Read the design and AI log](Caliper-Design.pdf)

[![Caliper homepage with the headline Clinical answers. Rules you can trace.](docs/screenshots/hero.webp)](https://caliper-anshul.vercel.app/)

| Official study result | Source rows reconciled | Exclusions logged |
| :--- | :--- | :--- |
| **66 people qualified** | **1,891,032** | **124,693** |

The official study counted people with type 2 diabetes who were at least 18 at their first metformin prescription and had an HbA1c above 5.7% on a later calendar day. SQL and Python agreed on exactly who qualified. A separate audit of the raw CSVs confirmed the same group.

## Explore the demo

The public demo opens without setup. **Study** and **Data quality** show the official results. **Build a search** runs the same Python and SQLite engine on 2,160 generated practice patients. Import the official ZIP locally to run additional questions on that dataset.

| | |
| --- | --- |
| **Compare two groups**<br>Two rules return 11. Switch the rule and watch which patient changes places.<br><br>[![Gold-dot swap loop. One patient joins and another leaves while the count stays at 11.](docs/screenshots/gold-dot.gif)](https://caliper-anshul.vercel.app/#challenge) | **Verify the official study**<br>Inspect the 66-patient result and the saved SQL and Python membership check.<br><br>[![Official study result and matching verification counts](docs/screenshots/study.webp)](https://caliper-anshul.vercel.app/#study) |
| **Explore Search History**<br>Raise the practice threshold from 5.7% to 6.5%. Compare 300 and 204, inspect the changed filter, or reopen a run.<br><br>[![Search History loop. The baseline has 300 patients and the stricter threshold has 204.](docs/screenshots/history.gif)](https://caliper-anshul.vercel.app/#history) | **Run a date-shift test**<br>Choose **Move dates and compare**. The synthetic fixture returns 11 before shifting and 11 after.<br><br>[![Safety test showing 11 qualifying patients before and after date shifting](docs/screenshots/date-shift.webp)](https://caliper-anshul.vercel.app/#checks) |

[![Data quality report showing kept and excluded records, with ranked exclusion reasons](docs/screenshots/data-quality.webp)](https://caliper-anshul.vercel.app/#quality)

## Run locally

Requires Python 3.11 or later. The local app uses only the standard library. Get the official synthetic dataset through the [Dumroo problem brief](Dumroo-Hackathon-3-Clinical-Data-Platform.pdf), then run the importer.

```bash
python caliper.py --data "path/to/coherent-clinical-data-csv.zip" --shift-dates --serve
```

Open [http://127.0.0.1:8765](http://127.0.0.1:8765) after the import finishes. The data argument also accepts a folder containing patients.csv, conditions.csv, medications.csv and observations.csv. Use `--database data/other.sqlite` for a separate store or `python caliper.py --serve` to reopen an existing one. Keep the source data, database and local ID key on your device.

## How Caliper works

| Stage | What happens |
| --- | --- |
| Import | Validate the four CSVs, check references, and log each rejected row with its source position and reason. |
| Normalize | Use calendar dates, map medications to generic names, validate lab units, collapse duplicate events and preserve empty optional stop dates. |
| De-identify | Drop direct identifiers and free text. Use stable keyed pseudonyms for linkage and optionally shift each person’s dates by one consistent offset. |
| Query | Apply diagnosis, medication, age and lab filters. Inspect the parameterized SQL or export the rules as a JSON receipt for replay. |
| Release | Withhold counts under 10 and block new queries that would split earlier result groups into groups of one through nine. |

The live site uses a Pyodide worker to run Python and SQLite in the browser. A local ZIP import saves the cleaned workspace for use after reload. Browser storage can be cleared or evicted. The local SQLite service persists release history for the same population and key. Separate stores and exports require coordinated disclosure review. Use synthetic data only.

### API

| Endpoint | Purpose |
| --- | --- |
| `POST /api/cohort` | Filter by diagnosis, drug, age, lab, threshold and timing. Withheld counts return JSON null. |
| `GET /api/overview` | Read source row reconciliation and transformation totals. |
| `GET /api/verify-study` | Compare SQL and Python membership using the active store. |
| `GET /api/checks` | Execute synthetic validation and disclosure checks. |
| `GET /api/replay/<case>` | Run a fixed teaching fixture for a study boundary. |

Lab thresholds use strict greater-than in the canonical unit. Later-day timing requires both a medication and a lab. Use **Save this query** to export a receipt and **Load saved query** to rerun its filters. The UI flags receipts from a different dataset.

## Tests and independent audit

```bash
python checks.py
python -m unittest -v test_judge
```

These cover calendar boundaries, duplicate and invalid inputs, date shifting, suppression, overlapping searches, concurrency, and rollback. For a desktop and mobile smoke test, install Python Playwright and run `python test_live.py` with Chrome available.

After importing the official dataset, point the independent audit at the extracted source folder. It compares raw CSV and SQLite membership without printing patient identifiers.

```bash
python audit_source.py --data "path/to/coherent-clinical-data-csv"
```

## Sources and credits

The input is the synthetic [MITRE Coherent Data Set](https://registry.opendata.aws/synthea-coherent-data/), licensed CC BY 4.0. Caliper’s design decisions, known limits, and AI disclosures are in the [one-page design summary](Caliper-Design.pdf). Research workflow references include [OHDSI Atlas](https://github.com/OHDSI/Atlas), [CohortDiagnostics](https://github.com/OHDSI/CohortDiagnostics) and [DataQualityDashboard](https://github.com/OHDSI/DataQualityDashboard). The hero uses Canvas 2D and locally bundled illustrations, Bricolage Grotesque and Manrope.
