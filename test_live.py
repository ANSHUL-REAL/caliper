import sys

url = sys.argv[1] if len(sys.argv) > 1 else "https://caliper-anshul.vercel.app"


def main():
    from playwright.sync_api import sync_playwright, expect

    with sync_playwright() as w:
        b = w.chromium.launch(channel="chrome")
        for width in [1440, 390]:
            p = b.new_page(
                viewport={"width": width, "height": 920}, reduced_motion="reduce"
            )
            errors = []
            p.on("pageerror", lambda e: errors.append(str(e)))
            p.on(
                "response", lambda r: errors.append(r.url) if r.status >= 400 else None
            )
            p.set_default_timeout(45000)
            p.goto(url)
            L = p.locator

            def text(s, t):
                expect(L(s)).to_contain_text(t, timeout=45000)

            def click(s):
                L(s).click()

            text(".count", "66")
            text("#linked", "3,539")
            text("#custom-result", "300 patients")
            text("#reference", "11")
            print(width, "initial", errors)
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
            click("#practice-check")
            text("#practice-status", "same 300")
            click("#verify-study")
            text("#scan-total", "66")
            text("#crosscheck-detail", "Saved verification")
            click("[data-guess=no]")
            text("#verdict", "Correct")
            click("#inspect")
            click("#rule-b")
            text("#lens-caption", "joins")
            expect(L("#lens-caption")).to_have_class("discovery-note")
            click("#rule-a")
            expect(L("#lens-caption")).not_to_have_class("discovery-note")
            click("#fold")
            click("#retry")
            for k in ["later", "underage", "same", "equal"]:
                click("[data-case=" + k + "]")
                text("#case-badge", "Included" if k == "later" else "Excluded")
            click("#fix-example")
            text("#case-badge", "Included")
            for k in ["diagnosis", "drug", "lab"]:
                click("[data-start=" + k + "]")
                text("#custom-result", "patients")
                print(k, L("#custom-result").inner_text())
            click("#clear")
            L("[name=drug]").fill("lisinopril")
            click("#run")
            text("#custom-result", "patients")
            click("#preset")
            text("#custom-result", "300 patients")
            L("[name=threshold]").fill("6.5")
            click("#run")
            text("#custom-result", "204 patients")
            text(".count", "66")
            click("#plan summary")
            text("#statement", ":threshold")
            text("#bindings", "6.5")
            with p.expect_download() as dl:
                click("#save-custom")
            saved = dl.value.path()
            L("[name=threshold]").fill("500")
            click("#run")
            text("#custom-result", "Withheld")
            expect(L("#history-bars button").last).to_have_attribute(
                "aria-label", "Search 8, Withheld"
            )
            text("#history-result", "Count withheld")
            expect(L("#history-changes")).not_to_contain_text("fewer patients")
            L("#history-bars button").nth(-2).click()
            text("#history-result", "204 patients")
            text("#history-changes", "from 5.7 to 6.5")
            text("#history-changes", "96 fewer patients")
            L("#history-reference").select_option(index=0)
            text("#history-changes", "Changed since search 1")
            click("#history-replay")
            expect(L("[name=threshold]")).to_have_value("6.5")
            L("#receipt-file").set_input_files(saved)
            text("#receipt-import-status", "Both runs returned 204")
            with p.expect_download() as dl:
                click("#download")
            L("#receipt-file").set_input_files(dl.value.path())
            text("#receipt-import-status", "different dataset")
            L("#receipt-file").set_input_files(saved)
            text("#receipt-import-status", "Both runs returned 204")
            for n, v in [(20, "Shareable"), (29, "Withheld"), (4, "Withheld")]:
                L("#subset").fill(str(n))
                text("#decision", v)
            L("#subset").fill("15")
            text("#balance-discovery", "Fifteen inside, fifteen outside.")
            L("#subset").fill("4")
            expect(L("#balance-discovery")).to_be_hidden()
            click(".field-notes summary")
            expect(L(".field-notes p")).to_be_visible()
            for k in ["patients", "conditions", "medications", "observations", "all"]:
                click("[data-source=" + k + "]")
                expect(L("[data-source=" + k + "]")).to_have_attribute(
                    "aria-pressed", "true"
                )
            click("#ledger summary")
            text("#ledger", "1,480,409")
            for btn in L("[data-test]").all():
                btn.click()
                text("#response", "PROTECTION WORKED")
            text(".shift-results", "Original dates")
            expect(L(".shift-results strong")).to_have_text(["11", "11"])
            click("#verify")
            text("#testSummary", "12 of 12")
            print(width, "features passed", errors)
            p.reload()
            text("#custom-result", "204 patients")
            expect(L("#history-bars button")).to_have_count(8)
            assert L("#subset").input_value() == "4"
            assert not errors, errors
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
            print(width, "reload passed")
            p.close()


if __name__ == "__main__":
    main()
