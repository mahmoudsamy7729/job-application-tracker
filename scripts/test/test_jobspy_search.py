import sys
import unittest
from unittest.mock import Mock, patch

from scripts.jobspy_search import configure_zip_search, same_zip_search, search


def page(size, error=None):
    result = Mock()
    result.attrs = {"errors": {"linkedin": error} if error else {}}
    result.to_json.return_value = "[" + ",".join(["{}"] * size) + "]"
    return result


class JobSpyTest(unittest.TestCase):
    def test_redirect_only_preserves_the_same_search(self):
        url = "https://www.ziprecruiter.com/jobs-search?search=AI+Engineer&location=Canada&days=1"
        target = url + "&zrbc=1"
        self.assertTrue(same_zip_search(url, target))
        for changed in [target.replace("Canada", "USA"), target.replace("days=1", "days=7"),
                        target.replace("www.", "other."), target.replace("jobs-search", "login"),
                        target + "&next=other", url]:
            self.assertFalse(same_zip_search(url, changed))

    def run_search(self, *pages, site="linkedin", country="Germany"):
        module = Mock()
        self.scrape = module.scrape_jobs
        self.scrape.side_effect = pages
        with patch.dict(sys.modules, {"jobspy": module}), patch("time.sleep"):
            return search(dict(site=site, country=country, title="AI Engineer",
                               hours=24, limit=50, fetchDescription=False))

    def test_board_names_and_filters(self):
        for source, board, country in [("ziprecruiter", "zip_recruiter", "Canada"),
                                       ("google_jobs", "google", "Germany"),
                                       ("hellowork", "hellowork", "France"),
                                       ("seek", "seek", "Australia"),
                                       ("seek", "seek", "New Zealand"),
                                       ("seek", "seek", "Singapore"),
                                       ("bayt", "bayt", "United Arab Emirates")]:
            with self.subTest(source=source):
                self.run_search(page(1), site=source, country=country)
                options = self.scrape.call_args.kwargs
                self.assertEqual(options["site_name"], [board])
                self.assertEqual(options["location"], country)
                if board == "seek":
                    self.assertEqual(options["country_indeed"], country)
                self.assertEqual(options["hours_old"], 24)
                self.assertEqual(options["search_term"], "AI Engineer")

    def test_google_careers_is_browser_only(self):
        with self.assertRaises(KeyError):
            self.run_search(page(1), site="google")

    def test_zip_failure_stage(self):
        import types
        for redirect in (True, False):
            url = "https://www.ziprecruiter.com/jobs-search?search=AI&location=Canada&days=1"
            denied = Mock(status_code=403, headers={})
            move = Mock(status_code=307, headers={"location": url + "&zrbc=1"}, url=url)
            class Session:
                get = Mock(side_effect=[move, denied] if redirect else [denied])
            board = types.SimpleNamespace(TLSRotating=Session)
            module = types.SimpleNamespace(ziprecruiter=board)
            warnings = []
            with patch.dict(sys.modules, {"jobspy": module, "jobspy.ziprecruiter": board}):
                configure_zip_search(warnings)
                self.assertEqual(board.TLSRotating().get(url), denied)
            self.assertEqual(Session.get.call_count, 2 if redirect else 1)
            self.assertIn("after redirect" if redirect else "initial request", warnings[0])

    def test_resume_transient_failure(self):
        result = self.run_search(page(10, "response status code 503"), page(40))
        self.assertEqual(len(result["jobs"]), 50)
        self.assertEqual(self.scrape.call_args.kwargs["offset"], 10)
        self.assertEqual(self.scrape.call_args.kwargs["results_wanted"], 40)

    def test_stop_on_restriction(self):
        for status in (403, 429):
            result = self.run_search(page(10, f"response status code {status} (blocked)"))
            self.assertIn(str(status), result["warning"])
            self.assertEqual(self.scrape.call_count, 1)
