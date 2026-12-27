import json
import sqlite3
import zipfile
from pathlib import Path
import caliper as c
import checks

db = None


def practice_store():
    """Generate fictional boundary cases from the study rules and code vocabulary."""
    tables = {name: [] for name in c.REQUIRED}
    medications = sorted(c.VOCAB["drugs"])
    labs = sorted(c.VOCAB["labs"])
    # Vary age, diagnosis, timing and test value independently across groups.
    # Replicas keep the worked examples large enough for safe comparisons.
    for group in range(180):
        age = 16 + (group * 23) % 65
        dose = "2018-05-02"
        day = ("2018-05-01", dose, "2018-05-03", "2018-05-08", "2018-05-21")[group % 5]
        value = (48 + (group * 7) % 33) / 10
        for replica in range(12):
            person = f"fixture-{group}-{replica}"
            tables["patients"].append(
                dict(Id=person, BIRTHDATE=f"{2018 - age}-05-02", DEATHDATE="")
            )
            diagnoses = ["38341003"] if group % 3 == 1 else ["44054006"]
            if group % 4 == 0:
                diagnoses.append("73211009")
            for code in diagnoses:
                tables["conditions"].append(
                    dict(PATIENT=person, CODE=code, START="2018-01-01", STOP="")
                )
            drug = ("860975", "314076", "860975", "259255")[group % 4]
            for code in {drug, medications[group % len(medications)]}:
                tables["medications"].append(
                    dict(
                        PATIENT=person,
                        CODE=code,
                        DESCRIPTION=c.VOCAB["drugs"][code],
                        START=dose,
                        STOP="",
                    )
                )
            other = labs[group % len(labs)]
            for code, reading in {other: 20 + group, "4548-4": value}.items():
                tables["observations"].append(
                    dict(
                        PATIENT=person,
                        CODE=code,
                        DATE=day,
                        TYPE="numeric",
                        VALUE=str(reading),
                        UNITS=c.VOCAB["labs"][code],
                    )
                )
    store = sqlite3.connect(":memory:")
    c.ingest(
        store,
        lambda name: checks.fixture_csv(tables, name),
        b"public-caliper-exercise-v1",
        shift=True,
    )
    c.protected_query(store, c.OFFICIAL)
    return store


def dispatch(path, body):
    global db
    if path == "practice":
        db = practice_store()
        return True
    if path == "groups":
        return db.execute("select person, bucket from release_groups").fetchall()
    if path == "restore":
        if db is None:
            db = sqlite3.connect("study.sqlite")
        with db:
            db.execute("delete from release_groups")
            db.executemany("insert into release_groups values (?,?)", body)
        return True
    if path == "import":
        with zipfile.ZipFile("input.zip") as archive:
            if sum(f.file_size for f in archive.infolist()) > 520_000_000:
                raise ValueError("Archive too large")
        c.build(Path("input.zip"), Path("study.sqlite"), Path("local.key"), True)
        db = sqlite3.connect("study.sqlite")
        return True
    if path == "/api/checks":
        return checks.run_checks()
    if path.startswith("/api/example/"):
        return checks.simulate(*map(int, path.split("/")[-3:]))
    if path == "/api/challenge":
        return checks.challenge()
    if path == "/api/cohort":
        return c.protected_query(db, body)
    if path == "/api/plan":
        return c.query_plan(db, body)
    if path == "/api/overview":
        report, shift = db.execute("select * from meta").fetchone()
        files = json.loads(report)
        changes = db.execute("select * from conversions").fetchall()
        if files["patients"]["kept"] < 10:
            files = {name: dict.fromkeys(row) for name, row in files.items()}
            changes = []
        return dict(files=files, shifted=bool(shift), normalizations=changes)
    if path == "/api/verify-study":
        if c.protected_query(db, c.OFFICIAL)["suppressed"]:
            return dict(status="withheld", sql=None, scan=None)
        result = c.verify_study(db)
        if result["status"] != "match":
            result.update(sql=None, scan=None)
        return result
    raise ValueError()
