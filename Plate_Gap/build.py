"""
build.py — put the English and Chinese versions of Plate Gap into one page

Run after changing anything in src/:
    python3 build.py

Outputs:
    index.html  (one file, no other requests except the English font)
"""

import pathlib
import re

HERE = pathlib.Path(__file__).resolve().parent
read = lambda name: (HERE / "src" / name).read_text(encoding="utf-8")

# page.html marks each spot with a comment naming the file that goes there
page = re.sub(r"/\*((?:en|zh)/[\w.]+)\*/|<!--((?:en|zh)/[\w.]+)-->",
              lambda m: read(m[1] or m[2]), read("page.html"))
(HERE / "index.html").write_text(page, encoding="utf-8")
print(f"index.html, {len(page.encode()) / 1024:.0f} KB")
