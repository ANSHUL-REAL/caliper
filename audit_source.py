"""Independent check for the original MITRE synthetic CSV folder only."""

import argparse
from contextlib import closing
import csv
from datetime import date
import hmac
from pathlib import Path
import sqlite3
import sys

import caliper


def source_members(folder, key):
    """Use descriptions and source dates without the importer or code map."""

    def rows(name):
        with (folder / (name + ".csv")).open(
            encoding="utf-8-sig", newline=""
        ) as stream:
            yield from csv.DictReader(stream, strict=True)

    births = {
        row["Id"]: date.fromisoformat(row["BIRTHDATE"]) for row in rows("patients")
    }
    diabetes = {
        row["PATIENT"] for row in rows("conditions") if row["CODE"] == "44054006"
    }
    first = {}
    for row in rows("medications"):
        if "metformin" in row["DESCRIPTION"].casefold():
            person = row["PATIENT"]
            day = date.fromisoformat(row["START"][:10])
            first[person] = min(day, first.get(person, date.max))

    eligible = set()
    for person in diabetes.intersection(first):
        start, birth = first[person], births[person]
        age = (
            start.year
            - birth.year
            - ((start.month, start.day) < (birth.month, birth.day))
        )
        if age >= 18:
            eligible.add(person)
    included = set()
    for row in rows("observations"):
        person = row["PATIENT"]
        if (
            row["CODE"] == "4548-4"
            and row["UNITS"] == "%"
            and person in eligible
            and date.fromisoformat(row["DATE"][:10]) > first[person]
            and float(row["VALUE"]) > 5.7
        ):
            included.add(hmac.digest(key, person.encode(), "sha256").hex()[:32])
    return included


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", required=True, type=Path)
    parser.add_argument("--database", type=Path, default=Path("data/caliper.sqlite"))
    parser.add_argument("--key-file", type=Path, default=Path("data/caliper.key"))
    args = parser.parse_args()
    try:
        key = args.key_file.read_bytes()
        if len(key) != 32:
            raise ValueError()
        raw = source_members(args.data, key)
        with closing(
            sqlite3.connect(args.database.resolve().as_uri() + "?mode=rw", uri=True)
        ) as db:
            if (
                caliper.protected_query(db, caliper.OFFICIAL)["suppressed"]
                or len(raw) < caliper.MIN_COUNT
            ):
                sys.exit("Comparison withheld by privacy rules.")
            if raw != caliper._members(db, caliper.OFFICIAL):
                sys.exit(
                    "Membership differs. Check the data version, key and cleaning decisions."
                )
        print("PASS  Raw CSV and database membership agree.")
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, csv.Error):
        sys.exit(
            "Could not compare. Use the original four CSVs and matching local store."
        )


if __name__ == "__main__":
    main()
