"""Index catalog IDs once per sync. Ambiguous matches never contribute runtime facts."""

import re
from collections import defaultdict

DEPLOYMENT = re.compile(
    r"(?:[-_.](?:prod(?:uction)?|deploy(?:ment)?|staging)(?:[-_.]?\d+)?)$", re.I
)


def normalized(value):
    # Retain version digits and model qualifiers; strip only deployment suffixes.
    return re.sub(r"[^\w]+|_", "", DEPLOYMENT.sub("", value).casefold())


class IdentityIndex:
    def __init__(self, inventories):
        self.facts = defaultdict(dict)
        self.exact = defaultdict(set)
        self.normal = defaultdict(set)
        for source, catalog in inventories.items():
            for provider, rows in catalog.items():
                for model, facts in rows.items():
                    key = (provider, model)
                    self.facts[key][source] = facts
                    for value in (model, provider + "/" + model):
                        self.exact[value.casefold()].add(key)
                    token = normalized(model.rsplit("/", 1)[-1])
                    if token:
                        self.normal[token].add(key)

    def match(self, route, preferred="", manual=None):
        if manual:
            matches, confidence = {manual}, "manual"
        else:
            leaf = route.rsplit("/", 1)[-1]
            matches = self.exact.get(route.casefold())
            confidence = "exact"
            if not matches:
                matches = self.exact.get(leaf.casefold())
                confidence = "qualified_leaf"
            if not matches:
                matches = self.normal.get(normalized(leaf), set())
                confidence = "normalized"
            preferred_matches = {k for k in matches if k[0] == preferred}
            matches = preferred_matches or matches
        if len(matches) != 1:
            return (
                {
                    "status": "ambiguous" if matches else "unknown",
                    "candidates": [list(k) for k in sorted(matches)[:8]],
                },
                {},
                {},
            )
        key = next(iter(matches))
        layers = self.facts.get(key, {})
        facts, sources = {}, {}
        for source in ("openrouter", "models.dev"):
            for name, value in layers.get(source, {}).items():
                facts[name], sources[name] = value, source
        return (
            {"status": confidence, "provider": key[0], "model": key[1]},
            facts,
            sources,
        )
