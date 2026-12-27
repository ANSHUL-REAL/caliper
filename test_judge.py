"""Run with python -m unittest -v test_judge. Uses temporary synthetic files."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import csv
import json
import sqlite3
from tempfile import TemporaryDirectory
import unittest

import caliper as c


class FolderTests(unittest.TestCase):
    def setUp(self):
        workspace = TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.folder = Path(workspace.name)
        self.db = self.folder / "store.sqlite"
        self.key = self.folder / "local.key"
        tables = {name: [] for name in c.FILES}
        for n in range(50):
            pid = "synthetic-" + str(999 - n)
            tables["patients"].append(
                dict(Id=pid, BIRTHDATE="2000-02-28", DEATHDATE="", FIRST="Demo Name")
            )
            if n < 30:
                tables["conditions"].append(
                    dict(PATIENT=pid, CODE="44054006", START="2021-01-01", STOP="")
                )
                tables["medications"].append(
                    dict(
                        PATIENT=pid,
                        CODE="860975",
                        DESCRIPTION="metformin",
                        START="2018-02-28T23:59:00-05:00",
                        STOP="",
                    )
                )
                tables["observations"].append(
                    dict(
                        PATIENT=pid,
                        CODE="4548-4",
                        TYPE="numeric",
                        DATE="2018-03-01T00:00:00+05:00",
                        VALUE="5.8" if n == 0 else "6.1",
                        UNITS="%",
                    )
                )
        base = tables["observations"][0]
        tables["observations"] += [
            dict(base, CODE="12345-6", UNITS="Demo Name"),
            dict(base, CODE="10834-0", UNITS="g/dL", VALUE="2"),
            dict(base, VALUE="NaN"),
        ]
        for name, rows in tables.items():
            with (self.folder / (name + ".csv")).open("w", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=list(rows[0]))
                writer.writeheader()
                writer.writerows(reversed(rows))
                f.write("\n")
        self.result = c.build(self.folder, self.db, self.key, False)

    def read(self, filters):
        with closing(sqlite3.connect(self.db)) as db:
            return c.protected_query(db, filters)

    def test_alternate_folder_and_calendar(self):
        self.assertEqual(self.result["count"], 30)
        for q in [
            dict(drug="metformin"),
            dict(lab="4548-4", threshold=5.7),
            dict(diagnosis="44054006"),
        ]:
            self.assertEqual(self.read(q)["count"], 30)
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(c.verify_study(db)["status"], "match")
            self.assertEqual(
                db.execute(
                    "select value,unit from observations where code='10834-0'"
                ).fetchone(),
                (20, "g/L"),
            )
            self.assertEqual(
                db.execute(
                    "select count(*) from audit where reason='blank row'"
                ).fetchone()[0],
                4,
            )
            self.assertEqual(db.execute("select count(*) from audit").fetchone()[0], 6)
            self.assertNotIn("Demo Name", "".join(db.iterdump()))

    def test_no_untrusted_labels(self):
        self.assertNotIn(
            "Demo Name", json.dumps(self.read(dict(lab="12345-6", threshold=1)))
        )
        for q in [
            dict(drug="Demo Name"),
            dict(patient="synthetic-999"),
            dict(age=True, drug="metformin"),
            dict(lab="4548-4", threshold=float("inf")),
            {},
        ]:
            with self.assertRaises(ValueError):
                self.read(q)

    def test_persistent_concurrent_guard(self):
        requests = [dict(c.OFFICIAL, threshold=t) for t in [5.8, 5.7] * 5]
        with ThreadPoolExecutor(max_workers=5) as pool:
            results = list(pool.map(self.read, requests))
        self.assertEqual([r["count"] for r in results], [None, 30] * 5)
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(c.query(db, requests[0])["count"], 29)

    def test_shift_and_stable_ids(self):
        def snapshot():
            with closing(sqlite3.connect(self.db)) as db:
                return dict(db.execute("select person,born from patients")), c._members(
                    db, c.OFFICIAL
                )

        original, people = snapshot()
        c.build(self.folder, self.db, self.key, True)
        shifted, again = snapshot()
        self.assertEqual(original.keys(), shifted.keys())
        self.assertEqual(people, again)
        with closing(sqlite3.connect(self.db)) as db:
            for table, field, day in [
                ("conditions", "started", "2021-01-01"),
                ("medications", "started", "2018-02-28"),
                ("observations", "day", "2018-03-01"),
            ]:
                for person, event in db.execute(f"select person,{field} from {table}"):
                    offset = c.calendar_day(shifted[person]) - c.calendar_day(
                        original[person]
                    )
                    self.assertTrue(1 <= offset.days <= 180)
                    self.assertEqual(
                        c.calendar_day(event) - c.calendar_day(day), offset
                    )

    def test_rebuild_keeps_released_groups(self):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("update release_groups set bucket=77 where bucket=0")
            before = dict(db.execute("select * from release_groups"))
        c.build(self.folder, self.db, self.key, True)
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(before, dict(db.execute("select * from release_groups")))

    def test_plan_matches_query(self):
        with closing(sqlite3.connect(self.db)) as db:
            plan = c.query_plan(db, c.OFFICIAL)
            self.assertNotIn("synthetic-", json.dumps(plan))
            self.assertIn(":threshold", plan["statement"])
            self.assertEqual(
                len(db.execute(plan["statement"], plan["bindings"]).fetchall()), 30
            )

    def test_failed_rebuild_preserves_store(self):
        (self.folder / "observations.csv").write_text("invalid header")
        with self.assertRaises(ValueError):
            c.build(self.folder, self.db, self.key, True)
        self.assertEqual(self.read(c.OFFICIAL)["count"], 30)


class ExampleTests(unittest.TestCase):
    def test_boundaries_and_corrections(self):
        from checks import simulate

        for age in (16, 17, 18, 80):
            for day in (-3, 0, 1, 14):
                for tenths in (40, 57, 58, 100):
                    with self.subTest(age=age, day=day, tenths=tenths):
                        result = simulate(age, day, tenths)
                        self.assertTrue(result["passed"])
                        self.assertEqual(
                            result["included"], age >= 18 and day >= 1 and tenths >= 58
                        )
                        self.assertTrue(simulate(**result["fix"])["included"])
