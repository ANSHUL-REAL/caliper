"""Caliper clinical cohort workbench. Python 3.11+ standard library only."""

import argparse
from collections import Counter
from contextlib import closing
from datetime import date, datetime, timedelta
import csv
from threading import Lock
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import math
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import tempfile
from urllib.parse import urlsplit
import zipfile

ROOT = Path(__file__).resolve().parent
FILES = ("patients", "conditions", "medications", "observations")
MIN_COUNT = 10
OFFICIAL = {
    "diagnosis": "44054006",
    "drug": "metformin",
    "lab": "4548-4",
    "threshold": 5.7,
    "age": 18,
    "timing": "after",
}
SCHEMA = """
create table patients (person text primary key, born text, died text);
create table conditions (person text, code text, started text, ended text,
    unique (person, code, started, ended));
create table medications (person text, code text, drug text, started text, ended text, age integer,
    unique (person, code, drug, started, ended));
create table observations (person text, code text, day text, value real, unit text,
    unique (person, code, day, value, unit));
create table audit (source text, row_number integer, reason text);
create table conversions (source text, reason text, affected integer);
"""
REQUIRED = {
    "patients": {"Id", "BIRTHDATE", "DEATHDATE"},
    "conditions": {"PATIENT", "CODE", "START", "STOP"},
    "medications": {"PATIENT", "CODE", "DESCRIPTION", "START", "STOP"},
    "observations": {"PATIENT", "CODE", "DATE", "VALUE", "UNITS", "TYPE"},
}


VOCAB = json.loads((ROOT / "vocabulary.json").read_text(encoding="utf-8"))
DRUG_NAMES = set(VOCAB["drugs"].values())
DRUG_NAMES.update(
    ingredient for drug in VOCAB["drugs"].values() for ingredient in drug.split(" + ")
)


class Rejected(ValueError):
    pass


def calendar_day(value):
    if not value:
        raise Rejected("missing required date")
    try:
        if len(value) > 10:
            datetime.fromisoformat(value)
        return date.fromisoformat(value[:10])
    except ValueError:
        raise Rejected("invalid calendar date") from None


def age_on(born, day):
    return day.year - born.year - ((day.month, day.day) < (born.month, born.day))


def valid_code(raw):
    if not re.fullmatch(r"(?:\d{1,18}(?:-\d)?|DALY|QALY|QOLS)", raw):
        raise Rejected("missing or invalid clinical code")
    return raw


def ingest(connection, sources, secret, vocab=None, shift=False):
    vocab = vocab or VOCAB
    units = dict(vocab["labs"])
    patients = {}
    report = {}
    connection.executescript(SCHEMA)
    for name in FILES:
        stats = Counter(rows=0, kept=0)
        changes = Counter()
        records, audit = [], []
        columns = {"patients": 3, "conditions": 4, "medications": 6, "observations": 5}
        placeholders = ",".join("?" * columns[name])
        statement = f"insert or ignore into {name} values ({placeholders})"

        def flush():
            before = connection.total_changes
            for number, record in records:
                if not connection.execute(statement, record).rowcount:
                    audit.append((name, number, "duplicate normalized row"))
                    stats["duplicate normalized row"] += 1
            stats["kept"] += connection.total_changes - before
            connection.executemany("insert into audit values (?,?,?)", audit)
            records.clear()
            audit.clear()

        with sources(name) as stream:
            reader = csv.reader(stream, strict=True)
            fields = next(reader, [])
            if len(set(fields)) != len(fields) or not REQUIRED[name].issubset(fields):
                raise ValueError(f"{name}.csv is missing required columns")
            while True:
                number = reader.line_num + 1
                try:
                    values = next(reader)
                except StopIteration:
                    break
                except csv.Error:
                    stats["rows"] += 1
                    stats["malformed CSV"] += 1
                    audit.append((name, number, "malformed CSV"))
                    continue
                stats["rows"] += 1
                try:
                    if not values:
                        raise Rejected("blank row")
                    if len(values) != len(fields):
                        raise Rejected("wrong column count")
                    row = dict(zip(fields, values))
                    key = row["Id" if name == "patients" else "PATIENT"].strip()
                    if not key:
                        raise Rejected("missing patient ID")
                    if name == "patients":
                        born = calendar_day(row["BIRTHDATE"])
                        died = (
                            calendar_day(row["DEATHDATE"]) if row["DEATHDATE"] else None
                        )
                        digest = hmac.digest(secret, key.encode(), "sha256")
                        person = digest.hex()[:32]
                        offset = timedelta(
                            days=1 + int.from_bytes(digest[-2:], "big") % 180
                            if shift
                            else 0
                        )
                        if died and died < born:
                            raise Rejected("death before birth")
                        previous = patients.get(key)
                        if previous:
                            raise Rejected(
                                "duplicate normalized row"
                                if previous[1:] == (born, offset, died)
                                else "conflicting patient row"
                            )
                        record = (
                            person,
                            (born + offset).isoformat(),
                            (died + offset).isoformat() if died else "",
                        )
                        patients[key] = (person, born, offset, died)
                    else:
                        if key not in patients:
                            raise Rejected("unknown patient")
                        person, born, offset, _ = patients[key]
                        code = valid_code(row["CODE"].strip())
                        start_raw = row["DATE" if name == "observations" else "START"]
                        started = calendar_day(start_raw)
                        timestamp_date = len(start_raw) > 10
                        if started < born:
                            raise Rejected("event before birth")
                        start = (started + offset).isoformat()
                        if name == "observations":
                            if row["TYPE"].strip().lower() != "numeric":
                                raise Rejected("categorical observation excluded")
                            unit = row["UNITS"].strip()
                            if not row["VALUE"].strip():
                                raise Rejected("blank lab value")
                            try:
                                value = float(row["VALUE"])
                            except ValueError:
                                raise Rejected("invalid lab value") from None
                            if not math.isfinite(value):
                                raise Rejected("invalid lab value")
                            if not re.fullmatch(
                                r"[A-Za-z0-9#%/_.{}\[\]*^()+ µμ° -]{1,40}", unit
                            ):
                                raise Rejected("invalid lab unit")
                            if code not in units and unit not in vocab["labs"].values():
                                raise Rejected("unrecognized lab unit")
                            expected = units.setdefault(code, unit)
                            if unit != expected:
                                if (code, unit, expected) == ("10834-0", "g/dL", "g/L"):
                                    value *= 10
                                    if not math.isfinite(value):
                                        raise Rejected("invalid converted lab value")
                                elif (unit, expected) != ("[iU]/L", "U/L"):
                                    raise Rejected("incompatible lab unit")
                                unit = expected
                                changes["lab units converted"] += 1
                            record = (person, code, start, value, unit)
                        else:
                            ended = calendar_day(row["STOP"]) if row["STOP"] else None
                            if ended and ended < started:
                                raise Rejected("stop before start")
                            end = (ended + offset).isoformat() if ended else ""
                            record = (person, code, start, end)
                            if name == "medications":
                                drug = vocab["drugs"].get(code)
                                if drug is None:
                                    if re.search(
                                        r"\bmetformin\b", row["DESCRIPTION"], re.I
                                    ):
                                        drug = "metformin"
                                    else:
                                        raise Rejected("unmapped drug code")
                                record = (
                                    person,
                                    code,
                                    drug,
                                    start,
                                    end,
                                    age_on(born, started),
                                )
                                changes["drug names standardized"] += 1
                            if not ended:
                                changes["optional stop date blank"] += 1
                        if timestamp_date:
                            changes["timestamps reduced to calendar day"] += 1
                    records.append((number, record))
                except (Rejected, OverflowError) as error:
                    reason = (
                        str(error)
                        if isinstance(error, Rejected)
                        else "date outside supported range"
                    )
                    stats[reason] += 1
                    audit.append((name, number, reason))
                if len(records) + len(audit) >= 4096:
                    flush()
            flush()
        connection.executemany(
            "insert into conversions values (?,?,?)",
            [(name, reason, total) for reason, total in changes.items()],
        )
        stats["removed"] = connection.execute(
            "select count(*) from audit where source=?", (name,)
        ).fetchone()[0]
        if stats["removed"] + stats["kept"] != stats["rows"]:
            raise ValueError("Row reconciliation failed.")
        report[name] = dict(stats)
        connection.commit()
    connection.executescript("""
    create index diagnosis_lookup on conditions (code, person);
    create index drug_lookup on medications (drug, person, started, age);
    create index lab_lookup on observations (code, person, day, value);
    create table meta (report text, shifted integer);
    """)
    connection.execute(
        "insert into meta values (?, ?)", (json.dumps(report), int(shift))
    )
    connection.commit()
    return report


def _select(connection, filters):
    if not isinstance(filters, dict) or set(filters) - set(OFFICIAL):
        raise ValueError("Only supported cohort filters are accepted.")
    diagnosis, drug, lab = (
        filters.get(key, "") for key in ("diagnosis", "drug", "lab")
    )
    for code in (diagnosis, lab):
        if not isinstance(code, str) or (
            code and not re.fullmatch(r"(?:\d{1,18}(?:-\d)?|DALY|QALY|QOLS)", code)
        ):
            raise ValueError("Enter a valid SNOMED or LOINC code.")
    if not isinstance(drug, str) or not re.fullmatch(
        r"[A-Za-z0-9 +/(),-]{0,100}", drug
    ):
        raise ValueError("Enter a generic medication name.")
    if drug and drug.strip().lower() not in DRUG_NAMES:
        raise ValueError("Choose a recognized medication.")
    timing = filters.get("timing", "any")
    threshold, minimum_age = filters.get("threshold"), filters.get("age")
    if timing not in ("any", "after") or (timing == "after" and not (drug and lab)):
        raise ValueError("Later-day comparison requires both a drug and a lab.")
    if threshold is not None and (
        not lab or type(threshold) not in (float, int) or not -1e12 <= threshold <= 1e12
    ):
        raise ValueError("Enter a finite lab threshold and a lab code.")
    if minimum_age is not None and (
        not drug or type(minimum_age) is not int or not 0 <= minimum_age <= 130
    ):
        raise ValueError("Age at first dose needs a drug and an age from 0 to 130.")
    tests, bindings, rules = [], {}, []
    if diagnosis:
        bindings["diagnosis"] = diagnosis
        tests.append(
            "exists (select 1 from conditions c where c.person=p.person and c.code=:diagnosis)"
        )
        rules.append(f"SNOMED {diagnosis} · diagnosis on any date")
    join = ""
    if drug:
        bindings["drug"] = drug.lower().strip()
        join = """join (select person, min(started) as first_day from medications
                   where instr(' + ' || drug || ' + ', ' + ' || :drug || ' + ')>0 group by person) first on first.person=p.person"""
        rules.append(f"Earliest {bindings['drug']} start per patient")
    if minimum_age is not None:
        bindings["age"] = minimum_age
        tests.append("""exists (select 1 from medications m where m.person=p.person
                    and instr(' + ' || m.drug || ' + ', ' + ' || :drug || ' + ')>0 and m.started=first.first_day and m.age>=:age)""")
        rules.append(f"Age ≥ {minimum_age} on first start day")
    if lab:
        bindings["lab"] = lab
        predicate = "exists (select 1 from observations o where o.person=p.person and o.code=:lab"
        if threshold is not None:
            bindings["threshold"] = threshold
            predicate += " and o.value>:threshold"
        if timing == "after":
            predicate += " and o.day>first.first_day"
        tests.append(predicate + ")")
        unit = connection.execute(
            "select unit from observations where code=? limit 1", (lab,)
        ).fetchone()
        if unit and unit[0] not in VOCAB["labs"].values():
            unit = None
        label = f"LOINC {lab}"
        if threshold is not None:
            label += f" strictly above {threshold:g}" + (f" {unit[0]}" if unit else "")
        rules.append(
            label
            + (" · later calendar day only" if timing == "after" else " · any date")
        )
    if not rules:
        raise ValueError("Choose at least one diagnosis, lab, or drug.")
    where = " where " + " and ".join(tests) if tests else ""
    return " from patients p " + join + where, bindings, rules


def _members(connection, filters):
    fragment, bindings, _ = _select(connection, filters)
    return {
        row[0] for row in connection.execute("select p.person" + fragment, bindings)
    }


class ReleaseHistory:
    """Track indistinguishable groups across releases in this server process."""

    def __init__(self, population):
        self.groups = [set(population)]
        self.lock = Lock()

    def permit(self, members):
        if len(members) < MIN_COUNT:
            return False
        with self.lock:
            proposed = []
            for group in self.groups:
                inside = group & members
                outside = group - members
                if inside and outside and min(len(inside), len(outside)) < MIN_COUNT:
                    return False
                proposed.extend(part for part in (inside, outside) if part)
            self.groups = proposed
            return True


def query(connection, filters, history=None):
    fragment, bindings, rules = _select(connection, filters)
    if history is None:
        count = connection.execute("select count(*)" + fragment, bindings).fetchone()[0]
        allowed = count >= MIN_COUNT
    else:
        members = {
            row[0] for row in connection.execute("select p.person" + fragment, bindings)
        }
        count = len(members)
        allowed = history.permit(members)
    return {
        "count": count if allowed else None,
        "suppressed": not allowed,
        "minimum": MIN_COUNT,
        "rules": rules,
        "measure": "Distinct patients",
    }


def query_plan(db, filters):
    """Describe the membership query without executing or returning patient rows."""
    fragment, bindings, _ = _select(db, filters)
    return {"statement": "select p.person" + fragment, "bindings": bindings}


def protected_query(db, filters):
    """Serialize release decisions and persist only group assignments in this store."""
    db.execute("begin immediate")
    try:
        db.execute(
            "create table if not exists release_groups(person text primary key, bucket integer)"
        )
        groups = {}
        for person, bucket in db.execute(
            "select p.person, r.bucket from patients p left join release_groups r using(person)"
        ):
            groups.setdefault(bucket, set()).add(person)
        history = ReleaseHistory([])
        history.groups = list(groups.values())
        initial = len(history.groups)
        if None in groups:
            history.permit(_members(db, OFFICIAL))
        result = query(db, filters, history)
        if None in groups or len(history.groups) != initial:
            db.executemany(
                "insert or replace into release_groups values (?,?)",
                (
                    (person, i)
                    for i, group in enumerate(history.groups)
                    for person in group
                ),
            )
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


def carry_history(db, database):
    """Keep released partitions across offline rebuilds of the same population."""
    if not database.is_file():
        return
    with closing(
        sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)
    ) as previous:
        if not previous.execute(
            "select 1 from sqlite_master where type='table' and name='release_groups'"
        ).fetchone():
            return
        groups = dict(previous.execute("select person, bucket from release_groups"))
    if groups.keys() != {row[0] for row in db.execute("select person from patients")}:
        return
    with db:
        db.execute(
            "create table release_groups(person text primary key, bucket integer)"
        )
        db.executemany("insert into release_groups values (?,?)", groups.items())


def build(source, database, key_file, shift):
    if not source.exists():
        raise ValueError("Data path was not found.")
    if database.resolve() in {(source / f"{name}.csv").resolve() for name in FILES} | {
        source.resolve(),
        key_file.resolve(),
    }:
        raise ValueError("Choose a separate database output path.")
    database.parent.mkdir(parents=True, exist_ok=True)
    key_file.parent.mkdir(parents=True, exist_ok=True)
    try:
        with key_file.open("xb") as handle:
            handle.write(secrets.token_bytes(32))
    except FileExistsError:
        pass
    secret = key_file.read_bytes()
    if len(secret) != 32:
        raise ValueError("The local ID key must contain 32 bytes.")
    with tempfile.TemporaryDirectory(dir=database.parent) as temp:
        candidate = Path(temp) / "import.sqlite"
        with closing(sqlite3.connect(candidate)) as db:
            if source.is_dir():
                ingest(
                    db,
                    lambda name: (source / f"{name}.csv").open(
                        encoding="utf-8-sig", newline=""
                    ),
                    secret,
                    shift=shift,
                )
            else:
                with zipfile.ZipFile(source) as archive:
                    members = {Path(p).name: p for p in archive.namelist()}
                    if any(f"{name}.csv" not in members for name in FILES):
                        raise ValueError(
                            "ZIP must contain the four required CSV files."
                        )
                    ingest(
                        db,
                        lambda name: io.TextIOWrapper(
                            archive.open(members[name + ".csv"]),
                            encoding="utf-8-sig",
                            newline="",
                        ),
                        secret,
                        shift=shift,
                    )
            carry_history(db, database)
            result = protected_query(db, OFFICIAL)
        candidate.replace(database)
    return result


def verify_study(connection):
    """Cross-check the fixed study with a Python scan of the clean tables."""
    connection.execute("begin")
    try:
        members = _members(connection, OFFICIAL)
        primary = len(members)
        diabetes = {
            person
            for (person,) in connection.execute(
                "select person from conditions where code=?", (OFFICIAL["diagnosis"],)
            )
        }
        earliest = {}
        for person, drug, day, age in connection.execute(
            "select person, drug, started, age from medications"
        ):
            if person not in diabetes or OFFICIAL["drug"] not in drug.split(" + "):
                continue
            current = earliest.get(person)
            if current is None or day < current[0]:
                earliest[person] = (day, age)
        eligible = {
            person: day
            for person, (day, age) in earliest.items()
            if age >= OFFICIAL["age"]
        }
        qualified = set()
        for person, day, value in connection.execute(
            "select person, day, value from observations where code=?",
            (OFFICIAL["lab"],),
        ):
            dose = eligible.get(person)
            if dose is not None and day > dose and value > OFFICIAL["threshold"]:
                qualified.add(person)
        audited = len(qualified)
        if primary < MIN_COUNT or audited < MIN_COUNT:
            return {"status": "withheld", "sql": None, "scan": None}
        return {
            "status": "match" if members == qualified else "mismatch",
            "sql": primary,
            "scan": audited,
        }
    finally:
        connection.rollback()


def serve(database, port):
    from checks import CASES, replay, run_checks, challenge, simulate

    with closing(sqlite3.connect(database)) as db:
        study_allowed = not protected_query(db, OFFICIAL)["suppressed"]

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            return

        def send_data(self, status, data, content_type):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header(
                "Content-Security-Policy",
                "default-src 'self'; style-src 'self'; frame-ancestors 'none'",
            )
            self.end_headers()
            self.wfile.write(data)

        def send_json(self, data, status=200):
            self.send_data(status, json.dumps(data).encode(), "application/json")

        def do_GET(self):
            path = urlsplit(self.path).path
            if path == "/api/overview":
                with sqlite3.connect(
                    database.resolve().as_uri() + "?mode=ro", uri=True
                ) as db:
                    raw, shifted = db.execute(
                        "select report, shifted from meta"
                    ).fetchone()
                    changes = db.execute("select * from conversions").fetchall()
                    report = json.loads(raw)
                    if report["patients"]["kept"] < MIN_COUNT:
                        for row in report.values():
                            for field in row:
                                row[field] = None
                        changes = []
                    self.send_json(
                        {
                            "files": report,
                            "shifted": bool(shifted),
                            "normalizations": changes,
                        }
                    )
                db.close()
            elif path.startswith("/api/example/"):
                match = re.fullmatch(
                    r"/api/example/([0-9]{2})/(-?[0-9]{1,2})/([0-9]{2,3})", path
                )
                try:
                    if not match:
                        raise ValueError
                    self.send_json(simulate(*map(int, match.groups())))
                except ValueError:
                    self.send_json(
                        {"error": "Choose values within the example range."}, 400
                    )
            elif path.startswith("/api/replay/") and path.rsplit("/", 1)[-1] in CASES:
                self.send_json(replay(path.rsplit("/", 1)[-1]))
            elif path == "/api/verify-study":
                with closing(
                    sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)
                ) as db:
                    outcome = verify_study(db)
                    if not study_allowed or outcome["status"] != "match":
                        outcome.update(sql=None, scan=None)
                        if not study_allowed:
                            outcome["status"] = "withheld"
                    self.send_json(outcome)
            elif path == "/api/drugs":
                self.send_json(sorted(DRUG_NAMES))
            elif path == "/api/challenge":
                self.send_json(challenge())
            elif path == "/api/checks":
                self.send_json(run_checks())
            elif path in ("/bricolage-grotesque.woff2", "/manrope.woff2"):
                self.send_data(
                    200, (ROOT / "web" / path[1:]).read_bytes(), "font/woff2"
                )
            elif path == "/lab.webp":
                self.send_data(
                    200, (ROOT / "web" / "lab.webp").read_bytes(), "image/webp"
                )
            elif path == "/helix.js":
                self.send_data(
                    200,
                    (ROOT / "web" / "helix.js").read_bytes(),
                    "text/javascript; charset=utf-8",
                )
            elif path in ("/", "/style.css", "/app.js"):
                name, content = {
                    "/": ("index.html", "text/html"),
                    "/style.css": ("style.css", "text/css"),
                    "/app.js": ("app.js", "text/javascript"),
                }[path]
                self.send_data(
                    200, (ROOT / "web" / name).read_bytes(), content + "; charset=utf-8"
                )
            else:
                self.send_json({"error": "Page unavailable."}, 404)

        def do_POST(self):
            if self.path not in ("/api/cohort", "/api/plan"):
                self.send_json({"error": "Page unavailable."}, 404)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if (
                    not 1 <= length <= 4096
                    or self.headers.get_content_type() != "application/json"
                ):
                    raise ValueError("Send a small JSON query.")
                data = json.loads(self.rfile.read(length))
                with closing(sqlite3.connect(database, timeout=20)) as db:
                    result = (
                        query_plan if self.path == "/api/plan" else protected_query
                    )(db, data)
                self.send_json(result)
            except sqlite3.Error:
                self.send_json({"error": "Store unavailable. Retry the query."}, 503)
            except (ValueError, UnicodeError, RecursionError):
                self.send_json(
                    {
                        "error": "Check the diagnosis, drug, lab, timing, and numeric filters."
                    },
                    400,
                )

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"Caliper is ready at http://127.0.0.1:{port}", flush=True)
    server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, help="CSV folder or official ZIP")
    parser.add_argument("--database", type=Path, default=Path("data/caliper.sqlite"))
    parser.add_argument("--key-file", type=Path, default=Path("data/caliper.key"))
    parser.add_argument("--shift-dates", action="store_true")
    parser.add_argument("--serve", action="store_true")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    try:
        if args.data:
            print(
                json.dumps(
                    build(args.data, args.database, args.key_file, args.shift_dates)
                ),
                flush=True,
            )
        if args.serve:
            if not args.database.is_file():
                raise ValueError("Run with --data before starting the server.")
            serve(args.database, args.port)
        if not args.data and not args.serve:
            parser.print_help()
    except (ValueError, OSError, sqlite3.Error, zipfile.BadZipFile) as error:
        message = (
            str(error)
            if type(error) is ValueError
            else "Could not complete the local file or database operation."
        )
        sys.exit(message)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
