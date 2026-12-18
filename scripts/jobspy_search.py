"""One read-only JobSpy query. Keep stdout a single JSON document."""
import contextlib
import json
import re
import sys
import time
from urllib.parse import parse_qs, urlsplit


def same_zip_search(current, destination):
    source, target = urlsplit(current), urlsplit(destination)
    if (target.scheme != "https" or target.netloc != "www.ziprecruiter.com"
            or source.netloc != target.netloc or source.path != target.path
            or not re.fullmatch(r"/jobs-search(?:/\d+)?", target.path)):
        return False
    before = parse_qs(source.query, keep_blank_values=True)
    after = parse_qs(target.query, keep_blank_values=True)
    return (set(after) - set(before) == {"zrbc"} and "search" in before
            and "location" in before and all(after.get(k) == v for k, v in before.items()))


def configure_zip_search(warnings):
    # JobSpy 1.5 disables redirects. Limit this adapter to the ZipRecruiter
    # module in this single-query process and follow the canonical search once.
    import jobspy.ziprecruiter as zip_board

    class ZipSearchSession(zip_board.TLSRotating):
        def get(self, url, **kwargs):
            response = super().get(url, **kwargs)
            path = urlsplit(url).path
            if not re.fullmatch(r"/jobs-search(?:/\d+)?", path):
                return response
            page = path.removeprefix("/jobs-search/") if path != "/jobs-search" else "1"
            stage = "initial request"
            destination = response.headers.get("location", "")
            if response.status_code == 307 and same_zip_search(response.url, destination):
                stage = "after redirect"
                response = super().get(destination, allow_redirects=False)
            if response.status_code != 200:
                warnings.append(f"ZipRecruiter search page {page} failed ({stage}).")
            return response

    zip_board.TLSRotating = ZipSearchSession


def search(query):
    from jobspy import scrape_jobs

    country = query["country"]
    region = {"United States": "USA", "United Kingdom": "UK", "United Arab Emirates": "UAE"}.get(country, country)
    site = {"ziprecruiter": "zip_recruiter", "linkedin": "linkedin", "indeed": "indeed",
            "glassdoor": "glassdoor", "bayt": "bayt", "google_jobs": "google",
            "hellowork": "hellowork", "seek": "seek"}[query["site"]]
    options = dict(
        site_name=[site],
        search_term=query["title"],
        location=country,
        country_indeed=region if site in ("indeed", "glassdoor", "seek") else "USA",
        fetch_description=query["fetchDescription"],
        hours_old=query["hours"],
        description_format="plain",
        verbose=1,
    )
    limit = query["limit"]
    records = []
    warnings = []
    for attempt in range(2):
        jobs = scrape_jobs(**options, results_wanted=limit - len(records), offset=len(records))
        records.extend(json.loads(jobs.to_json(orient="records", date_format="iso")))
        errors = jobs.attrs.get("errors", {})
        if jobs.attrs.get("warnings"):
            warnings.append("JobSpy reported warnings. Some details may be missing.")
        if not errors:
            break
        # Only resume complete LinkedIn pages after a transient failure.
        # Never retry a denial, throttle, challenge or unknown error.
        error = str(errors.get(site, ""))
        status = re.fullmatch(r"response status code (\d{3}).*", error)
        code = status.group(1) if status else None
        transient = code in {"500", "502", "503", "504"} or (
            not code and "read timed out" in error.lower() and not re.search(
                r"403|429|blocked|denied|challenge|rate limit", error, re.I))
        if (not attempt and transient and query["site"] == "linkedin"
                and not query["fetchDescription"] and 0 < len(records) < limit
                and len(records) % 10 == 0):
            time.sleep(3)
            continue
        if error == "no job data returned":
            warnings.append("The source returned no readable job data.")
        else:
            warnings.append(f"JobSpy stopped (HTTP {code})." if code else "JobSpy reported a source error.")
        break
    rows = []
    for job in records:
        rows.append({
            "title": job.get("title") or "",
            "company": job.get("company") or "",
            "url": job.get("job_url") or "",
            # Names the employer when the board lists the hiring platform (Avature, Workday...) as the company.
            "directUrl": job.get("job_url_direct") or "",
            "location": job.get("location") or "",
            "date": (job.get("date_posted") or "")[:10],
            "description": job.get("description") or "",
        })
    if not rows:
        warnings.append("No results returned. Source may be unavailable or restricted.")
    return {"jobs": rows, "warning": " ".join(warnings)}


if __name__ == "__main__":
    with contextlib.redirect_stdout(sys.stderr):
        query = json.loads(sys.argv[1])
        warnings = []
        if query["site"] == "ziprecruiter":
            configure_zip_search(warnings)
        result = search(query)
        if warnings:
            result["warning"] = " ".join([*warnings, result["warning"]]).strip()
    print(json.dumps(result, ensure_ascii=False))
