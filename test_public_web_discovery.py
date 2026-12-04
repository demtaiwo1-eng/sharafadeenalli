import io
import sys
import unittest
from urllib.error import HTTPError
from unittest.mock import patch

sys.path.insert(0, "scripts")
import public_web_discovery as discovery


class DiscoveryRulesTests(unittest.TestCase):
    def test_search_interface_terms_are_filtered(self):
        for phrase in ["AI Mode", "Next", "Past 24 hours", "Past month", "Oyo Rooms"]:
            with self.subTest(phrase=phrase):
                self.assertFalse(discovery.is_relevant_term(phrase))

    def test_subject_and_oyo_terms_are_kept(self):
        for phrase in [
            "Senator Sharafadeen Alli",
            "Sarafadeen Alli constituency projects",
            "Oyo State public statements",
            "Ibadan Ogbomoso public service"
        ]:
            with self.subTest(phrase=phrase):
                self.assertTrue(discovery.is_relevant_term(phrase))

    def test_missing_robots_file_allows_public_page(self):
        error = HTTPError("https://example.org/robots.txt", 404, "Not Found", {}, None)
        with patch.object(discovery, "urlopen", side_effect=error):
            self.assertTrue(discovery.robots_allowed("https://example.org/public/article"))

    def test_forbidden_robots_file_fails_closed(self):
        error = HTTPError("https://example.org/robots.txt", 403, "Forbidden", {}, None)
        with patch.object(discovery, "urlopen", side_effect=error):
            self.assertFalse(discovery.robots_allowed("https://example.org/public/article"))

    def test_robots_disallow_is_respected(self):
        robots = io.BytesIO(b"User-agent: *\nDisallow: /private\n")
        with patch.object(discovery, "urlopen", return_value=robots):
            self.assertFalse(discovery.robots_allowed("https://example.org/private/article"))
            robots.seek(0)
            with patch.object(discovery, "urlopen", return_value=io.BytesIO(b"User-agent: *\nDisallow: /private\n")):
                self.assertTrue(discovery.robots_allowed("https://example.org/public/article"))


if __name__ == "__main__":
    unittest.main()
