"""Generate offline creator metadata from an upstream Models.dev generateCatalog export."""

import argparse
import json
from pathlib import Path
import re

parser = argparse.ArgumentParser()
parser.add_argument("export", type=Path)
parser.add_argument("revision")
args = parser.parse_args()
if not re.fullmatch(r"[a-f0-9]{40}", args.revision):
    parser.error("Provide the upstream Git SHA")
data = json.loads(args.export.read_text())["models"]
fields = (
    "name",
    "family",
    "limit",
    "reasoning",
    "tool_call",
    "temperature",
    "modalities",
    "release_date",
    "knowledge",
)
path = Path(__file__).resolve().parents[1] / "backend/portal/data/creators.jsonl"
with path.open("w") as stream:
    print(json.dumps({"revision": args.revision}), file=stream)
    for ident, row in sorted(data.items()):
        if ident != row["id"] or "/" not in ident:
            raise ValueError(ident)
        trimmed = {k: row[k] for k in fields if k in row}
        print(
            json.dumps([ident, trimmed], ensure_ascii=False, separators=(",", ":")),
            file=stream,
        )
