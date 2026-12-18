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
            if not matches and "/" in route:
                org = route.split("/")[-2].lower()
                canonical = ALIASES.get(org, org)
                matches = set().union(
                    *(
                        self.exact.get(alias + "/" + leaf.casefold(), set())
                        for alias in (
                            canonical,
                            *[a for a, c in ALIASES.items() if c == canonical],
                        )
                    )
                )
                confidence = "alias"
            if not matches:
                matches = self.exact.get(leaf.casefold())
                confidence = "qualified_leaf"
            if not matches:
                matches = self.normal.get(normalized(leaf), set())
                confidence = "normalized"
            # Punctuation between digits is significant (e.g. 3.1 versus 31).
            if confidence == "normalized":
                matches = {
                    k
                    for k in matches
                    if re.findall(r"\d+", DEPLOYMENT.sub("", leaf))
                    == re.findall(r"\d+", DEPLOYMENT.sub("", k[1].split("/")[-1]))
                }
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


# These aliases describe creators, never API routes or model variants.
ALIASES = {
    "deepseek-ai": "deepseek",
    "meta-llama": "meta",
    "moonshotai": "moonshot",
    "minimaxai": "minimax",
    "mistralai": "mistral",
    "qwen": "alibaba",
    "x-ai": "xai",
    "z-ai": "zhipu",
}
CREATORS = {
    "deepseek": "DeepSeek",
    "meta": "Meta",
    "google": "Google",
    "moonshot": "Moonshot AI",
    "minimax": "MiniMax",
    "mistral": "Mistral AI",
    "alibaba": "Alibaba",
    "openai": "OpenAI",
    "anthropic": "Anthropic",
    "nvidia": "NVIDIA",
    "xai": "xAI",
    "zhipu": "Zhipu AI",
    "cohere": "Cohere",
}
FAMILIES = {
    "gemma": ("Google", "gemma"),
    "gemini": ("Google", "gemini"),
    "kimi": ("Moonshot AI", "kimi"),
    "qwen": ("Alibaba", "qwen"),
    "llama": ("Meta", "meta"),
    "claude": ("Anthropic", "claude"),
    "gpt": ("OpenAI", "openai"),
    "grok": ("xAI", "xai"),
    "nemotron": ("NVIDIA", "nvidia"),
    "glm": ("Zhipu AI", "zhipu"),
    "mistral": ("Mistral AI", "mistral"),
    "deepseek": ("DeepSeek", "deepseek"),
    "minimax": ("MiniMax", "minimax"),
}
ICONS = (
    set(CREATORS)
    | {v[1] for v in FAMILIES.values()}
    | {
        "azure",
        "huggingface",
        "ollama",
        "lmstudio",
        "vllm",
        "groq",
        "openrouter",
        "together",
        "fireworks",
        "cerebras",
    }
)


def artwork(model_id, facts, preset):
    prefix, _, leaf = model_id.lower().rpartition("/")
    author = prefix.rsplit("/", 1)[-1]
    author = ALIASES.get(author, author)
    family = facts.get("family")
    key = next(
        (
            k
            for k in FAMILIES
            if re.match(k + r"(?:$|[-_.\d])", (family or leaf).lower())
        ),
        None,
    )
    owner, logo = FAMILIES.get(key, (None, None))
    org = (
        facts.get("organization")
        or facts.get("developer")
        or CREATORS.get(author)
        or owner
    )
    org_key = next(
        (k for k, v in CREATORS.items() if org and v.lower() == org.lower()), None
    )
    icon = facts.get("logo_key") or logo or org_key or preset
    return org, family or key, icon if icon in ICONS else None
