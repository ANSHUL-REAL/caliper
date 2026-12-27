import json
import sqlite3
import zipfile
from pathlib import Path
import caliper as c
import checks

db = None


def dispatch(path, body):
    global db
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
