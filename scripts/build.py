"""Build BenchArena from the public Benchmark Radar release."""
import hashlib
import html
import io
import json
import re
import shutil
import sys
import time
import urllib.request
import zipfile
from pathlib import Path
from xml.etree.ElementTree import Element, ElementTree, SubElement

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
DIST = ROOT / "dist"
MANIFEST = "https://benchmarkradar.ai/data/cli/manifest.json"
SITE = "https://bencharena.org"


def download(url):
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=90) as response:
                return response.read()
        except OSError:
            if attempt == 4:
                raise
            time.sleep(2 ** attempt)
    raise RuntimeError("Download retries exhausted")


def release():
    manifest = json.loads(download(MANIFEST))
    artifact = manifest["artifact"]
    cache = ROOT / ".cache" / artifact["sha256"]
    if not cache.exists():
        contents = download(artifact["url"])
        if hashlib.sha256(contents).hexdigest() != artifact["sha256"]:
            raise ValueError("Benchmark Radar archive checksum mismatch")
        cache.parent.mkdir(exist_ok=True)
        cache.write_bytes(contents)
    contents = cache.read_bytes()
    if hashlib.sha256(contents).hexdigest() != artifact["sha256"]:
        raise ValueError("Cached archive checksum mismatch")
    with zipfile.ZipFile(io.BytesIO(contents)) as archive:
        records = json.loads(archive.read("benchmark-index.json"))["benchmarks"]
        citation = archive.read("CITATION.txt")
    if len(records) != manifest["benchmark_count"]:
        raise ValueError("Benchmark Radar catalog count does not match manifest")
    return manifest, records, citation


def main():
    manifest, records, citation = release()
    slugs = set()
    keys = set()
    for row in records:
        if not re.fullmatch(r"[A-Za-z0-9_-]+", row["slug"]):
            raise ValueError(f'Invalid URL slug {row["slug"]!r}')
        if row["slug"] in slugs or row["key"] in keys:
            raise ValueError(f'Duplicate Radar identity {row["key"]!r}')
        slugs.add(row["slug"])
        keys.add(row["key"])

    stage = ROOT / "dist.build"
    shutil.copytree(WEB, stage, dirs_exist_ok=True, ignore=shutil.ignore_patterns("detail.html"))
    (stage / "_data").mkdir(exist_ok=True)
    template = (WEB / "detail.html").read_text()
    catalog = []
    for row in sorted(records, key=lambda item: item["name"].casefold()):
        slug = row["slug"]
        name = html.escape(row["name"])
        description = html.escape(row.get("description") or "")
        direction = (row.get("library_direction") or {}).get("primary") or "Unclassified"
        item = [slug, row["name"], direction, row.get("aliases") or [], row["key"]]
        catalog.append(item)
        page = stage / "bench" / slug
        page.mkdir(parents=True, exist_ok=True)
        (page / "index.html").write_text(
            re.sub(r"\{\{(name|description|slug|direction)\}\}",
                   lambda match: {"name": name, "description": description,
                                  "slug": slug, "direction": html.escape(direction)}[match[1]],
                   template),
            encoding="utf-8",
        )
        (stage / "_data" / f"{slug}.json").write_text(
            json.dumps({"key": row["key"], "name": row["name"], "direction": direction}),
            encoding="utf-8",
        )
    (stage / "catalog.json").write_text(json.dumps({
        "version": manifest["data_version"],
        "updated": manifest["generated_at"],
        "benchmarks": catalog,
    }, ensure_ascii=False), encoding="utf-8")
    (stage / "citations.txt").write_bytes(citation)
    sitemap = Element("urlset", xmlns="http://www.sitemaps.org/schemas/sitemap/0.9")
    for path in ["/", "/arena/", *(f"/bench/{item[0]}/" for item in catalog)]:
        SubElement(SubElement(sitemap, "url"), "loc").text = SITE + path
    ElementTree(sitemap).write(stage / "sitemap.xml", encoding="utf-8", xml_declaration=True)
    if DIST.exists():
        shutil.rmtree(DIST)
    stage.rename(DIST)
    print(f"Built {len(records)} benchmark pages from {manifest['data_version']}")


if __name__ == "__main__":
    sys.exit(main())
