"""Run the production importer and query against fixtures derived from the brief."""

from contextlib import closing
from datetime import date, timedelta
import csv
import io
import sqlite3

from caliper import (
    OFFICIAL,
    REQUIRED,
    ingest,
    query,
    _members,
    verify_study,
    MIN_COUNT,
    ReleaseHistory,
)


def fixture_csv(tables, name):
    stream = io.StringIO()
    writer = csv.DictWriter(stream, sorted(REQUIRED[name]))
    writer.writeheader()
    writer.writerows(tables[name])
    stream.seek(0)
    return stream


# Public teaching examples, built entirely from synthetic fixture values.
CASES = {
    "later": (
        "Later-day test",
        "2000-05-02",
        "2018-05-02",
        "2018-05-03",
        "6.1",
        True,
        "The lab was taken after the first dose day and exceeds 5.7%.",
    ),
    "same": (
        "Same-day test",
        "2000-05-02",
        "2018-05-02",
        "2018-05-02",
        "6.1",
        False,
        "The lab clock time is later, but both events share the same calendar day.",
    ),
    "equal": (
        "Exactly 5.7%",
        "2000-05-02",
        "2018-05-02",
        "2018-05-03",
        "5.7",
        False,
        "A value equal to 5.7% fails the strict greater-than rule.",
    ),
    "underage": (
        "Underage at first dose",
        "2000-05-03",
        "2018-05-02",
        "2018-05-03",
        "6.1",
        False,
        "The patient turns 18 before the lab, one day after the first dose.",
    ),
}


def replay(case):
    label, born, dose, lab, value, expected, explanation = CASES[case]
    return run_example(label, born, dose, lab, value, expected, explanation)


def simulate(age, days, tenths):
    """Vary just one synthetic case alongside ten fixed controls."""
    if not (16 <= age <= 80 and -3 <= days <= 14 and 40 <= tenths <= 100):
        raise ValueError("Outside simulation range")
    dose = date(2018, 5, 2)
    lab = dose + timedelta(days=days)
    born = dose.replace(year=dose.year - age)
    misses = []
    if age < OFFICIAL["age"]:
        misses.append("Age at first prescription must be at least 18.")
    if days < 1:
        misses.append(
            "The earliest eligible test date is May 3, one day after the prescription."
        )
    if tenths / 10 <= OFFICIAL["threshold"]:
        misses.append("At one decimal place, 5.8% is the first value above 5.7%.")
    message = (
        " ".join(misses)
        or "All three rules pass. This example counts once, even with repeated qualifying tests."
    )
    result = run_example(
        "Your example",
        born.isoformat(),
        dose.isoformat(),
        lab.isoformat(),
        f"{tenths / 10:.1f}",
        not misses,
        message,
    )
    result["fix"] = dict(age=max(age, 18), days=max(days, 1), tenths=max(tenths, 58))
    return result


def run_example(label, born, dose, lab, value, expected, explanation):
    tables = {name: [] for name in REQUIRED}
    for index in range(11):
        candidate = index == 10
        patient = f"example-{index}"
        tables["patients"].append(
            dict(
                Id=patient, BIRTHDATE=born if candidate else "1999-01-01", DEATHDATE=""
            )
        )
        tables["conditions"].append(
            dict(PATIENT=patient, CODE="44054006", START="2020-01-01", STOP="")
        )
        start = dose if candidate else "2018-05-02"
        tables["medications"].append(
            dict(
                PATIENT=patient,
                CODE="860975",
                DESCRIPTION="Metformin",
                START=start + "T09:00:00Z",
                STOP="",
            )
        )
        day = lab if candidate else "2018-05-03"
        tables["observations"].append(
            dict(
                PATIENT=patient,
                CODE="4548-4",
                TYPE="numeric",
                DATE=day + "T14:00:00Z",
                VALUE=value if candidate else "6.1",
                UNITS="%",
            )
        )
    counts = []
    for shifted in (False, True):
        with closing(sqlite3.connect(":memory:")) as db:
            ingest(
                db,
                lambda name: fixture_csv(tables, name),
                b"caliper fixed public fixtures",
                shift=shifted,
            )
            counts.append(query(db, OFFICIAL)["count"])
    return dict(
        label=label,
        dose=dose,
        lab=lab,
        value=value,
        explanation=explanation,
        included=counts[0] == 11,
        count=counts[0],
        shifted=counts[1],
        passed=counts == [10 + int(expected)] * 2,
    )


def challenge():
    """An isolated cohort where a timing error cancels a threshold error."""
    tables = {name: [] for name in REQUIRED}
    for index in range(12):
        patient = f"challenge-{index}"
        tables["patients"].append(
            dict(Id=patient, BIRTHDATE="1990-01-01", DEATHDATE="")
        )
        tables["conditions"].append(
            dict(PATIENT=patient, CODE="44054006", START="2020-01-01", STOP="")
        )
        tables["medications"].append(
            dict(
                PATIENT=patient,
                CODE="860975",
                DESCRIPTION="Metformin",
                START="2018-05-02",
                STOP="",
            )
        )
        tables["observations"].append(
            dict(
                PATIENT=patient,
                CODE="4548-4",
                TYPE="numeric",
                DATE="2018-05-02" if index == 11 else "2018-05-03",
                VALUE="5.9" if index == 10 else "6.1",
                UNITS="%",
            )
        )
    with closing(sqlite3.connect(":memory:")) as db:
        ingest(db, lambda name: fixture_csv(tables, name), b"public synthetic exercise")
        reference = _members(db, OFFICIAL)
        alternate = _members(db, dict(OFFICIAL, timing="any", threshold=6.0))
        if min(len(reference), len(alternate)) < MIN_COUNT:
            return {"withheld": True}
        return {
            "reference": len(reference),
            "alternate": len(alternate),
            "sameMembers": reference == alternate,
            "verified": verify_study(db)["status"] == "match",
        }


def run_checks():
    ids = [f"fixture-{i}" for i in range(14)]
    tables = {name: [] for name in REQUIRED}
    for i, patient in enumerate(ids):
        tables["patients"].append(
            {"Id": patient, "BIRTHDATE": "2000-05-02", "DEATHDATE": ""}
        )
        tables["conditions"].append(
            {"PATIENT": patient, "CODE": "44054006", "START": "2021-01-01", "STOP": ""}
        )
        tables["medications"].append(
            {
                "PATIENT": patient,
                "CODE": "860975",
                "DESCRIPTION": "Metformin",
                "START": "2018-05-01" if i == 13 else "2018-05-02T09:00:00Z",
                "STOP": "",
            }
        )
        tables["observations"].append(
            {
                "PATIENT": patient,
                "CODE": "4548-4",
                "TYPE": "numeric",
                "DATE": "2018-05-02T12:00:00Z" if i == 11 else "2018-05-03T12:00:00Z",
                "VALUE": "5.7" if i == 12 else "6.1",
                "UNITS": "%",
            }
        )
    good = tables["observations"][0]
    tables["observations"].extend(
        [
            dict(good, UNITS="mg/dL"),
            dict(good, DATE="2018-02-30"),
            dict(good, PATIENT="unknown"),
            dict(good),
            dict(good, CODE="12345-6"),
        ]
    )
    tables["medications"].append(dict(tables["medications"][13], START="2018-05-03"))
    tables["conditions"][0]["START"] = "2022-01-01"
    results = []
    outcomes = []
    key = b"local fixture key for repeatable tests"
    for shifted in (False, True):
        with sqlite3.connect(":memory:") as db:
            stats = ingest(
                db, lambda name: fixture_csv(tables, name), key, shift=shifted
            )
            output = query(db, OFFICIAL)
            outcomes.append(output["count"])
            if not shifted:
                for title, reason, detail in [
                    (
                        "Wrong lab unit",
                        "incompatible lab unit",
                        "HbA1c in mg/dL was quarantined.",
                    ),
                    (
                        "Impossible date",
                        "invalid calendar date",
                        "February 30 was quarantined.",
                    ),
                    (
                        "Unknown patient",
                        "unknown patient",
                        "An orphan lab row never entered the store.",
                    ),
                    (
                        "Duplicate observation",
                        "duplicate normalized row",
                        "One repeated measurement was removed.",
                    ),
                ]:
                    passed = (
                        db.execute(
                            "select count(*) from audit where source='observations' and reason=?",
                            (reason,),
                        ).fetchone()[0]
                        == 1
                    )
                    results.append(dict(title=title, detail=detail, passed=passed))
                tiny = query(db, {"lab": "12345-6"})
                results.append(
                    dict(
                        title="Small cohort",
                        detail="The API withheld the exact patient count.",
                        passed=tiny["suppressed"] and tiny["count"] is None,
                    )
                )
                reconciled = all(
                    row["rows"] == row["kept"] + row["removed"]
                    for row in stats.values()
                )
                results.append(
                    dict(
                        title="Row reconciliation",
                        detail="Every input row was retained or accounted for.",
                        passed=reconciled,
                    )
                )
                results.append(
                    dict(
                        title="Identifier replacement",
                        detail="Synthetic source IDs stay out of clean tables.",
                        passed=db.execute(
                            "select count(*) from patients where person like 'fixture-%'"
                        ).fetchone()[0]
                        == 0,
                    )
                )
        db.close()
    results.append(
        dict(
            title="Calendar rules",
            detail="Same day, equality and underage first start were excluded.",
            passed=outcomes[0] == 11,
        )
    )
    results.append(
        dict(
            title="Date shifting",
            detail="Shifted dates produced the same count on the fixture.",
            passed=outcomes == [11, 11],
            before=outcomes[0],
            after=outcomes[1],
        )
    )
    history = ReleaseHistory(range(80))
    results.append(
        dict(
            title="Overlapping queries",
            detail="A second count that would isolate one person was withheld.",
            passed=history.permit(set(range(30)))
            and not history.permit(set(range(29)))
            and history.permit(set(range(30))),
        )
    )
    groups = ReleaseHistory(range(80))
    results.append(
        dict(
            title="Three-query inference",
            detail="A third filter that split a prior intersection into a tiny group was blocked.",
            passed=groups.permit(set(range(40)))
            and groups.permit(set(range(20, 60)))
            and not groups.permit(set(range(19, 39)) | set(range(60, 80))),
        )
    )
    results.append(
        dict(
            title="Minimum group size",
            detail="The release check withheld zero and nine, then allowed ten.",
            passed=all(
                ReleaseHistory(range(40)).permit(set(range(n))) == (n >= MIN_COUNT)
                for n in (0, 9, 10)
            ),
        )
    )
    return results


if __name__ == "__main__":
    results = run_checks()
    for item in results:
        print(f"{'PASS' if item['passed'] else 'FAIL'}  {item['title']}")
    for case in CASES:
        item = replay(case)
        results.append(item)
        print(f"{'PASS' if item['passed'] else 'FAIL'}  Replay: {item['label']}")
    result = challenge()
    assert result == dict(reference=11, alternate=11, sameMembers=False, verified=True)
    print("PASS  Equal counts, different membership")
    raise SystemExit(not all(item["passed"] for item in results))
