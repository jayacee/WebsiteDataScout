# ---------------------------------------------------------------------------
# Website Data Scout - Python runtime. The extension prepends CONFIG to this file.
# API mode uses only the Python standard library. Page-scraping mode needs
# BeautifulSoup:  pip install beautifulsoup4
# ---------------------------------------------------------------------------

import argparse
import csv
import email.utils
import io
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import datetime, timezone

TOOL = "Website Data Scout"
USER_AGENT = "Mozilla/5.0 (compatible; WebsiteDataScout-export/0.2; +python)"
MAX_RETRY_AFTER = 120.0


def log(message):
    print(message, file=sys.stderr, flush=True)


# ---------------------------------------------------------------- HTTP

def http(url, method="GET", headers=None, body=None, timeout=30.0):
    """Returns (status, lower-cased headers, raw bytes). HTTP errors are returned, not raised."""
    data = body.encode("utf-8") if isinstance(body, str) else body
    request = urllib.request.Request(url, data=data, method=method)
    request.add_header("User-Agent", USER_AGENT)
    for name, value in (headers or {}).items():
        request.add_header(name, value)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, {k.lower(): v for k, v in response.headers.items()}, response.read()
    except urllib.error.HTTPError as error:
        return error.code, {k.lower(): v for k, v in (error.headers or {}).items()}, error.read() or b""


def decode(raw, headers):
    match = re.search(r"charset=([\w-]+)", headers.get("content-type", ""), re.I)
    try:
        return raw.decode(match.group(1) if match else "utf-8", errors="replace")
    except LookupError:
        return raw.decode("utf-8", errors="replace")


def retry_after_seconds(value):
    if not value:
        return None
    value = value.strip()
    if re.fullmatch(r"\d+(\.\d+)?", value):
        return min(float(value), MAX_RETRY_AFTER)
    try:
        when = email.utils.parsedate_to_datetime(value)
        return max(0.0, min(MAX_RETRY_AFTER, (when - datetime.now(timezone.utc)).total_seconds()))
    except (TypeError, ValueError):
        return None


def fetch_with_retries(url, method, headers, body, limits, is_first, values_mode, stats):
    """Returns ("ok", status, headers, text) | ("skip", reason) | ("stop", reason, failed)."""
    attempt = 0
    while True:
        try:
            status, response_headers, raw = http(url, method, headers, body, limits["timeoutMs"] / 1000)
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            stats["failed"] += 1
            if attempt >= limits["maxRetries"]:
                return ("stop", f"Network error: {error}", True)
            wait = min(2 ** attempt, 60)
            log(f"Network error ({error}); retrying in {wait}s.")
            time.sleep(wait)
            attempt += 1
            continue
        if 200 <= status < 300:
            return ("ok", status, response_headers, decode(raw, response_headers))
        stats["failed"] += 1
        if status == 401:
            return ("stop", "HTTP 401: authentication is required. Add your own session cookie or token to HEADERS if you are allowed to.", True)
        if status == 403:
            return ("stop", "HTTP 403: access was denied by the website.", True)
        if status == 429:
            if attempt >= limits["maxRetries"]:
                return ("stop", "HTTP 429: the website is rate limiting requests. Increase the delay and try later.", True)
            wait = retry_after_seconds(response_headers.get("retry-after")) or min(5 * 2 ** attempt, 60)
            log(f"HTTP 429 (too many requests); waiting {round(wait)}s.")
            time.sleep(wait)
            attempt += 1
            continue
        if status >= 500:
            if attempt >= limits["maxRetries"]:
                return ("stop", f"HTTP {status}: server error persisted after {attempt + 1} attempts.", True)
            wait = min(2 * 2 ** attempt, 60)
            log(f"HTTP {status}; retrying in {wait}s.")
            time.sleep(wait)
            attempt += 1
            continue
        if values_mode and status in (400, 404, 410, 422):
            return ("skip", f"HTTP {status}")
        if status in (400, 404, 416) and not is_first:
            return ("stop", f"HTTP {status} after the first page - treating it as the end of the results.", False)
        return ("stop", f"HTTP {status}", True)


# ---------------------------------------------------------------- request parameters

def encode_value(value):
    # Like encodeURIComponent, but list separators stay readable (as sites usually send them).
    return urllib.parse.quote(str(value), safe=",|;:!*'()")


def set_query(url, name, encoded_value):
    """Sets (or with None, removes) one query parameter, leaving the others byte-for-byte unchanged."""
    parts = urllib.parse.urlsplit(url)
    out, found = [], False
    for pair in [p for p in parts.query.split("&") if p]:
        raw_key = pair.split("=", 1)[0]
        if urllib.parse.unquote_plus(raw_key) != name:
            out.append(pair)
            continue
        if not found and encoded_value is not None:
            out.append(f"{raw_key}={encoded_value}")
        found = True
    if not found and encoded_value is not None:
        out.append(f"{urllib.parse.quote(name, safe='')}={encoded_value}")
    return urllib.parse.urlunsplit(parts._replace(query="&".join(out)))


def get_path(value, path):
    for key in path:
        if isinstance(value, list):
            try:
                value = value[int(key)]
            except (ValueError, IndexError):
                return None
        elif isinstance(value, dict):
            value = value.get(key)
        else:
            return None
    return value


def set_path(value, path, new_value):
    if not path:
        return new_value
    head, rest = path[0], path[1:]
    if isinstance(value, list):
        copy = list(value)
        copy[int(head)] = set_path(copy[int(head)], rest, new_value)
        return copy
    base = dict(value) if isinstance(value, dict) else {}
    base[head] = set_path(base.get(head), rest, new_value)
    return base


def to_number(text):
    return float(text) if "." in text else int(text)


def apply_param(url, body, ref, value, delimiter=","):
    """Returns (url, body) with the parameter set. A list value is sent as a delimited list or JSON array."""
    is_list = isinstance(value, list)
    joiner = "," if delimiter == "json" else delimiter
    location, name = ref["location"], ref["name"]
    if location in ("query", "path"):
        encoded = joiner.join(encode_value(v) for v in value) if is_list else encode_value(value)
        if location == "query":
            return set_query(url, name, encoded), body
        parts = urllib.parse.urlsplit(url)
        segments = parts.path.split("/")
        segments[int(name)] = encoded
        return urllib.parse.urlunsplit(parts._replace(path="/".join(segments))), body
    try:
        data = json.loads(body) if body else None
    except ValueError:
        data = None
    if data is not None:
        path = [p for p in name.split(".") if p]
        existing = get_path(data, path)
        if is_list:
            if isinstance(existing, str) and delimiter != "json":
                new = joiner.join(value)
            else:
                numeric = isinstance(existing, list) and any(isinstance(x, (int, float)) and not isinstance(x, bool) for x in existing) and all(
                    re.fullmatch(r"-?\d+(\.\d+)?", v) for v in value
                )
                new = [to_number(v) for v in value] if numeric else list(value)
        else:
            new = str(value) if isinstance(existing, str) else value
        return url, json.dumps(set_path(data, path, new), separators=(",", ":"), ensure_ascii=False)
    form = [(k, v) for k, v in urllib.parse.parse_qsl(body or "", keep_blank_values=True) if k != name]
    form.append((name, joiner.join(value) if is_list else str(value)))
    return url, urllib.parse.urlencode(form)


def clear_param(url, body, ref):
    location, name = ref["location"], ref["name"]
    if location == "query":
        return set_query(url, name, None), body
    if location == "path":
        return url, body
    try:
        data = json.loads(body) if body else None
    except ValueError:
        data = None
    if data is not None:
        return url, json.dumps(set_path(data, [p for p in name.split(".") if p], None), separators=(",", ":"), ensure_ascii=False)
    form = [(k, v) for k, v in urllib.parse.parse_qsl(body or "", keep_blank_values=True) if k != name]
    return url, urllib.parse.urlencode(form)


# ---------------------------------------------------------------- parsing

XSSI_PREFIX = re.compile(r"^\s*(\)\]\}'?,?|while\s*\(1\);|for\s*\(;;\);)\s*")


def local_name(tag):
    return tag.split("}", 1)[1] if tag.startswith("{") else tag


def element_to_value(element):
    """Same rules as the extension: repeating children become lists, attributes become "@name"."""
    result = {}
    for key, value in element.attrib.items():
        if key.startswith("xmlns"):
            continue
        result["@" + local_name(key)] = value
    children = list(element)
    text = ((element.text or "") + "".join(child.tail or "" for child in children)).strip()
    if not children:
        if not result:
            return text
        if text:
            result["#text"] = text
        return result
    names = [local_name(child.tag) for child in children]
    counts = Counter(names)
    if len(counts) == 1 and len(children) > 1 and not result and not text:
        return [element_to_value(child) for child in children]
    for child, name in zip(children, names):
        value = element_to_value(child)
        if counts[name] > 1:
            result.setdefault(name, []).append(value)
        else:
            result[name] = value
    if text:
        result["#text"] = text
    return result


def parse_xml(text):
    if re.search(r"<!DOCTYPE[^>]*\[[\s\S]*?<!ENTITY", text, re.I) or re.search(r"<!DOCTYPE[^>[]*(SYSTEM|PUBLIC)", text, re.I):
        raise ValueError("XML with DTD entity or external DOCTYPE declarations is not processed for safety.")
    root = ET.fromstring(text.encode("utf-8"))
    return {local_name(root.tag): element_to_value(root)}


def parse_body(fmt, text):
    if fmt in ("json", "json-ld", "graphql"):
        return json.loads(XSSI_PREFIX.sub("", text, count=1))
    if fmt == "xml":
        return parse_xml(text)
    if fmt == "csv":
        return [{k.strip(): (v or "").strip() for k, v in row.items() if k is not None} for row in csv.DictReader(io.StringIO(text))]
    stripped = text.lstrip()
    if stripped.startswith(("{", "[")):
        return json.loads(XSSI_PREFIX.sub("", text, count=1))
    if stripped.startswith("<"):
        return parse_xml(text)
    raise ValueError(f"No parser for {fmt} responses.")


def extract_items(parsed, path, fmt):
    value = get_path(parsed, path)
    if fmt == "xml" and isinstance(value, dict) and len(value) == 1:
        (key, child), = value.items()
        if not key.startswith("@") and isinstance(child, (dict, list)):
            value = child
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        return [value]
    if value is None:
        return None
    if value == "":
        return []
    return [value]


HINT_PATTERNS = [
    ("hasMore", re.compile(r"^(has_?more|has_?next(_?page)?|more|more_?results|is_?last(_?page)?|last)$", re.I)),
    ("cursor", re.compile(r"^(next_?cursor|end_?cursor|cursor|next_?page_?token|continuation(_?token)?|after|scroll_?id|next_?token|page_?token)$", re.I)),
    ("next", re.compile(r"^(next|next_?page|next_?url|next_?link|next_?href)$", re.I)),
    ("total", re.compile(r"^(total|total_?count|total_?results|total_?items|total_?records|total_?hits|num_?found|total_?pages|page_?count|pages)$", re.I)),
    ("count", re.compile(r"^(count|size|per_?page|page_?size|limit|result_?count)$", re.I)),
    ("page", re.compile(r"^(page|current_?page|page_?number|page_?index|offset|skip|start)$", re.I)),
]


def find_hints(root, path=(), depth=0, out=None):
    out = [] if out is None else out
    if not isinstance(root, dict) or depth > 4:
        return out
    for key, child in root.items():
        for kind, pattern in HINT_PATTERNS:
            if pattern.match(key):
                if child is None or isinstance(child, (str, int, float, bool)):
                    out.append((kind, key, child))
                break
        if isinstance(child, dict):
            find_hints(child, path + (key,), depth + 1, out)
    return out


# ---------------------------------------------------------------- pagination

def value_batch(pagination, index):
    size = max(1, pagination.get("batchSize") or 1)
    return (pagination.get("values") or [])[index * size:(index + 1) * size]


def batch_count(pagination):
    size = max(1, pagination.get("batchSize") or 1)
    return -(-len(pagination.get("values") or []) // size)


def build_request(base, pagination, state):
    url, body = base["url"], base.get("body")
    ptype, ref = pagination["type"], pagination.get("param")
    if ptype == "none" or not ref:
        return url, body
    if ptype == "values":
        batch = value_batch(pagination, state["next"])
        value = batch[0] if len(batch) == 1 and pagination.get("delimiter") != "json" else batch
        return apply_param(url, body, ref, value, pagination.get("delimiter") or ",")
    if ptype == "cursor":
        return clear_param(url, body, ref) if state["cursor"] is None else apply_param(url, body, ref, state["cursor"])
    return apply_param(url, body, ref, state["next"])


def advance(pagination, state, parsed):
    """Moves to the next request. Returns a stop reason, or None to continue."""
    state["page"] += 1
    ptype = pagination["type"]
    if ptype == "none":
        return "Single request completed (no pagination configured)."
    if ptype == "values":
        state["next"] += 1
        if state["next"] >= batch_count(pagination):
            return f"All {len(pagination.get('values') or [])} values were requested."
        return None
    hints = find_hints(parsed)
    for kind, key, value in hints:
        is_last_flag = re.match(r"is_?last(_?page)?|^last$", key, re.I)
        if kind == "hasMore" and not is_last_flag and value in (False, "false"):
            return "The server indicated there are no more results."
        if kind == "hasMore" and is_last_flag and value in (True, "true"):
            return "The server indicated this was the last page."
    if ptype == "cursor":
        cursor = get_path(parsed, pagination.get("cursorResponsePath") or [])
        if cursor in (None, ""):
            return "No next cursor in the response - reached the end."
        cursor = str(cursor)
        if cursor == state["cursor"] or cursor in state["seen_cursors"]:
            return "The same cursor was returned again - stopped to avoid a loop."
        state["cursor"] = cursor
        state["seen_cursors"].add(cursor)
        return None
    value = state["next"] + pagination["increment"]
    state["next"] = value
    end = pagination.get("end")
    if end is not None and value > end:
        return f"Reached the configured end value ({end})."
    for kind, key, hint in hints:
        if kind != "total" or not isinstance(hint, (int, float)) or isinstance(hint, bool):
            continue
        if ptype == "offset" and re.search(r"total(_?count|_?results|_?items|_?records|_?hits)?$|num_?found", key, re.I) and value >= hint:
            return f"Collected all {hint} results reported by the server."
        if ptype == "page" and re.search(r"total_?pages|page_?count|^pages$", key, re.I) and value > hint:
            return f"Reached the last page ({hint}) reported by the server."
    return None


# ---------------------------------------------------------------- normalisation (mirrors the extension)

IDENTIFIER_NAME = re.compile(
    r"(^|[_\-.\s])(id|ids|uuid|guid|sku|upc|ean|isbn|gtin|code|zip|zipcode|postcode|postal|postal_?code|phone|tel|mobile|account|ref|reference|serial|barcode|asin|mpn)$|^(id|sku|zip|postcode)",
    re.I,
)
CURRENCY_SYMBOLS = {"$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", "₩": "KRW", "₽": "RUB", "₪": "ILS", "₫": "VND", "฿": "THB"}
CURRENCY_CODES = re.compile(r"^(AUD|USD|EUR|GBP|CAD|NZD|JPY|CNY|INR|CHF|SEK|NOK|DKK|SGD|HKD|ZAR|BRL|MXN|KRW)$", re.I)
PREFIXED_DOLLAR = re.compile(r"^(A|AU|US|C|CA|NZ|S|HK)\$$", re.I)
PREFIX_TO_CODE = {"A": "AUD", "AU": "AUD", "US": "USD", "C": "CAD", "CA": "CAD", "NZ": "NZD", "S": "SGD", "HK": "HKD"}
QUANTITY_UNITS = re.compile(
    r"^(units?|items?|pcs|pieces?|pack|packs|kg|g|mg|lb|lbs|oz|t|km|m|cm|mm|in|inch(es)?|ft|feet|mi|miles?|ml|l|litres?|liters?|gal|reviews?|ratings?|stars?|votes?|views?|sold|left|in stock|people|users?|min|mins|minutes?|h|hrs?|hours?|days?|kb|mb|gb|tb|w|kw|v|mah)$",
    re.I,
)
NUMBER_PART = re.compile(r"^[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$")
ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$")
URL_LIKE = re.compile(r"^(https?://|//|/[\w-])", re.I)
NUMERIC_TYPES = ("integer", "decimal", "currency", "percentage", "quantity")


def is_identifier_name(field):
    return bool(field) and bool(IDENTIFIER_NAME.search(field.split(".")[-1]))


def plain_number(text):
    if not NUMBER_PART.match(text):
        return None
    number = float(text.replace(",", ""))
    return int(number) if number.is_integer() and "." not in text else number


def resolve_currency(token):
    token = (token or "").strip()
    if not token:
        return None
    if token in CURRENCY_SYMBOLS:
        return CURRENCY_SYMBOLS[token]
    if PREFIXED_DOLLAR.match(token):
        return PREFIX_TO_CODE.get(token[:-1].upper())
    if CURRENCY_CODES.match(token):
        return token.upper()
    return None


def analyse_value(raw, field=None):
    """Returns (number or None, detected type)."""
    id_field = is_identifier_name(field)
    if raw is None:
        return None, "null"
    if isinstance(raw, bool):
        return None, "boolean"
    if isinstance(raw, (int, float)):
        return (None, "identifier") if id_field else (raw, "integer" if float(raw).is_integer() else "decimal")
    if isinstance(raw, list):
        return None, "array"
    if isinstance(raw, dict):
        return None, "object"
    text = str(raw).strip()
    if text == "":
        return None, "null"
    if re.fullmatch(r"(?i)true|false", text):
        return None, "boolean"
    if re.fullmatch(r"\d+", text):
        if (len(text) > 1 and text.startswith("0")) or len(text) > 15 or id_field:
            return None, "identifier"
        return int(text), "integer"
    if id_field:
        return None, "identifier"
    if ISO_DATE.match(text):
        return None, "date"
    if URL_LIKE.match(text):
        return None, "url"
    number = plain_number(text)
    if number is not None:
        return number, "integer" if isinstance(number, int) else "decimal"
    match = re.fullmatch(r"([+-]?[\d,]*\.?\d+)\s?%", text)
    if match and plain_number(match.group(1)) is not None:
        return plain_number(match.group(1)), "percentage"
    match = re.fullmatch(r"(?i)([^\d\s+-]{1,3}\$?|[A-Z]{3})?\s?([+-]?[\d,]*\.?\d+)\s?([A-Z]{3}|[^\d\s]{1})?", text)
    if match:
        amount = plain_number((match.group(2) or "").lstrip("+"))
        if amount is not None and (resolve_currency(match.group(1)) or resolve_currency(match.group(3))):
            return amount, "currency"
    match = re.fullmatch(r"([+-]?[\d,]*\.?\d+)\s?([a-zA-Z][a-zA-Z ]{0,10})", text)
    if match and QUANTITY_UNITS.match(match.group(2).strip()):
        amount = plain_number(match.group(1))
        if amount is not None:
            return amount, "quantity"
    return None, "string"


def clean_string(text):
    return re.sub(r"[ \s]+", " ", text).strip()


def convert_value(raw, out_type, path):
    if raw is None:
        return None
    if out_type == "raw":
        return raw
    if out_type == "string":
        return clean_string(raw) if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False) if isinstance(raw, (dict, list)) else str(raw)
    number, kind = analyse_value(raw, path)
    if out_type == "number":
        if number is not None:
            return number
        try:
            return to_number(str(raw).strip()) if str(raw).strip() else None
        except ValueError:
            return None
    if out_type == "boolean":
        if isinstance(raw, bool):
            return raw
        text = str(raw).strip().lower()
        return True if text in ("true", "yes", "1", "y") else False if text in ("false", "no", "0", "n", "") else None
    if kind == "identifier":
        return raw.strip() if isinstance(raw, str) else str(raw)
    if kind in NUMERIC_TYPES and number is not None:
        return number
    if kind == "boolean" and isinstance(raw, str):
        return raw.strip().lower() == "true"
    if kind == "null":
        return None
    return clean_string(raw) if isinstance(raw, str) else raw


def flatten_record(record, prefix="", depth=0, out=None):
    out = {} if out is None else out
    if not isinstance(record, dict):
        out[prefix or "value"] = record
        return out
    for key, value in record.items():
        path = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict) and value and depth < 3:
            flatten_record(value, path, depth + 1, out)
        else:
            out[path] = value
    return out


def standardise_name(name):
    text = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name.replace("@", " "))
    words = [w for w in re.split(r"[^A-Za-z0-9]+", text) if w]
    if not words:
        return "field"
    camel = words[0].lower() + "".join(w[0].upper() + w[1:].lower() for w in words[1:])
    return f"f{camel}" if camel[0].isdigit() else camel


def default_selections(raw_records):
    paths, used, selections = [], set(), []
    for record in raw_records[:200]:
        for path in flatten_record(record):
            if path not in paths:
                paths.append(path)
    for path in paths:
        base = name = standardise_name(path)
        n = 2
        while name in used:
            name, n = f"{base}{n}", n + 1
        used.add(name)
        selections.append({"path": path, "outputName": name, "type": "auto"})
    return selections


def normalise(raw_records, selections):
    records = []
    for raw in raw_records:
        flat = flatten_record(raw)
        out = {}
        for sel in selections:
            value = flat[sel["path"]] if sel["path"] in flat else get_path(raw, sel["path"].split("."))
            out[sel["outputName"]] = convert_value(value, sel["type"], sel["path"])
        records.append(out)
    return records


# ---------------------------------------------------------------- transformations and filters

def as_text(value):
    if value is None:
        return ""
    return json.dumps(value, ensure_ascii=False) if isinstance(value, (dict, list)) else str(value)


def compile_regex(pattern, flags=0):
    try:
        return re.compile(pattern, flags) if pattern else None
    except re.error:
        return None


def apply_transform(value, rule):
    op, arg, arg2 = rule["op"], rule.get("arg"), rule.get("arg2")
    if op == "regex":
        pattern = compile_regex(arg)
        if pattern is None or value is None:
            return value
        match = pattern.search(as_text(value))
        if not match:
            return None
        group = (1 if match.re.groups else 0) if arg2 in (None, "") else int(arg2)
        return match.group(group)
    if op == "replace":
        if value is None or not arg:
            return value
        pattern = compile_regex(arg)
        return pattern.sub(arg2 or "", as_text(value)) if pattern else as_text(value).replace(arg, arg2 or "")
    if op == "split":
        if value is None or isinstance(value, list):
            return value
        return [s.strip() for s in as_text(value).split(arg or ",") if s.strip()]
    if op == "lowercase":
        return value.lower() if isinstance(value, str) else value
    if op == "uppercase":
        return value.upper() if isinstance(value, str) else value
    if op == "prefix":
        return value if value in (None, "") else f"{arg or ''}{as_text(value)}"
    if op == "suffix":
        return value if value in (None, "") else f"{as_text(value)}{arg or ''}"
    if op == "default":
        return (arg or "") if value in (None, "") else value
    if op == "round":
        number = value if isinstance(value, (int, float)) and not isinstance(value, bool) else analyse_value(value)[0]
        if number is None:
            return value
        return round(number, max(0, min(10, int(arg or 0))))
    if op == "number":
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return value
        number = analyse_value(value)[0]
        return number
    return value


def matches_filter(value, rule):
    text, target, op = as_text(value), rule.get("value") or "", rule["op"]
    empty = value is None or text == "" or (isinstance(value, list) and not value)
    if op == "equals":
        return text == target
    if op == "notEquals":
        return text != target
    if op == "contains":
        return target.lower() in text.lower()
    if op == "notContains":
        return target.lower() not in text.lower()
    if op == "empty":
        return empty
    if op == "notEmpty":
        return not empty
    if op in ("gt", "lt"):
        number = value if isinstance(value, (int, float)) and not isinstance(value, bool) else analyse_value(value)[0]
        try:
            limit = float(target)
        except ValueError:
            return False
        return number is not None and (number > limit if op == "gt" else number < limit)
    if op == "regex":
        pattern = compile_regex(target, re.I)
        return bool(pattern and pattern.search(text))
    return True


def apply_rules(records, transforms, filters):
    for rule in transforms or []:
        for record in records:
            if rule["field"] in record:
                record[rule["field"]] = apply_transform(record[rule["field"]], rule)
    if filters:
        records = [r for r in records if all(matches_filter(r.get(f["field"]), f) for f in filters)]
    return records


# ---------------------------------------------------------------- deduplication

def stable(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


class Deduplicator:
    def __init__(self, config):
        self.mode, self.keys, self.seen = config.get("mode", "record"), config.get("keys") or [], set()

    def is_duplicate(self, record):
        if self.mode == "none":
            return False
        if self.mode == "keys" and self.keys:
            flat = flatten_record(record)
            key = stable([flat.get(k) for k in self.keys])
        else:
            key = stable(record)
        if key in self.seen:
            return True
        self.seen.add(key)
        return False


# ---------------------------------------------------------------- API extraction

def run_api(config, limits):
    api = config["api"]
    base = {"url": api["request"]["url"], "body": api["request"].get("body")}
    method = api["request"]["method"]
    headers = dict(HEADERS)
    if base["body"] and api["request"].get("bodyMimeType") and not any(k.lower() == "content-type" for k in headers):
        headers["Content-Type"] = api["request"]["bodyMimeType"]
    pagination = api["pagination"]
    values_mode = pagination["type"] == "values"
    state = {"page": 1, "next": 0 if values_mode else pagination.get("start", 1), "cursor": None, "seen_cursors": set()}
    dedupe = Deduplicator(config["dedupe"])
    stats = {"requests": 0, "failed": 0, "duplicates": 0, "pages": 0}
    records, seen_pages, stop_reason = [], set(), None

    while True:
        if stats["requests"] >= limits["maxRequests"]:
            stop_reason = f"Reached the maximum of {limits['maxRequests']} requests."
            break
        if len(records) >= limits["maxRecords"]:
            stop_reason = f"Reached the maximum of {limits['maxRecords']} records."
            break
        url, body = build_request(base, pagination, state)
        is_first = stats["requests"] == 0
        outcome = fetch_with_retries(url, method, headers, body if method == "POST" else None, limits, is_first, values_mode, stats)
        stats["requests"] += 1
        parsed = None
        if outcome[0] == "stop":
            stop_reason = outcome[1]
            break
        if outcome[0] == "skip":
            log(f"Skipped {url}: {outcome[1]}")
        else:
            _, _, response_headers, text = outcome
            items = None
            if text.strip():
                try:
                    parsed = parse_body(api["responseFormat"], text)
                    items = extract_items(parsed, api["recordPath"], api["responseFormat"])
                except (ValueError, ET.ParseError) as error:
                    if not values_mode:
                        stop_reason = f"Could not parse the response: {error}. Starts with: {text[:200]!r}"
                        break
                    log(f"Skipped {url}: could not parse the response.")
            if not items:
                if not values_mode:
                    stop_reason = "No more records returned - reached the end." if not is_first else f"No records found at {'.'.join(api['recordPath']) or '(root)'}."
                    break
                log(f"Skipped {url}: no records.")
            else:
                page_key = stable(items)
                if not values_mode and page_key in seen_pages:
                    stop_reason = "The same page of results was returned twice - stopped to avoid a loop."
                    break
                seen_pages.add(page_key)
                new = 0
                for item in items:
                    if len(records) >= limits["maxRecords"]:
                        break
                    if dedupe.is_duplicate(item):
                        stats["duplicates"] += 1
                        continue
                    records.append(item)
                    new += 1
                stats["pages"] += 1
                log(f"Request {stats['requests']}: {len(items)} records ({new} new).")
        stop_reason = advance(pagination, state, parsed)
        if stop_reason:
            break
        time.sleep(limits["delayMs"] / 1000)
    return records, stats, stop_reason


# ---------------------------------------------------------------- page scraping

URL_ATTRS = {"href", "src", "srcset", "action", "data-src", "poster"}
ALLOWED_ATTRS = re.compile(r"^(href|src|srcset|alt|title|datetime|content|value|data-[\w-]+|aria-label|poster|id|class|name|rel|type)$", re.I)


def read_field(item, selector, base_url):
    match = re.match(r"^(.*?)@([\w-]+)$", selector)
    css, attr = (match.group(1).strip(), match.group(2)) if match else (selector.strip(), None)
    element = item.select_one(css) if css else item
    if element is None:
        return ""
    if attr:
        if not ALLOWED_ATTRS.match(attr):
            return ""
        value = element.get(attr)
        value = " ".join(value) if isinstance(value, list) else (value or "")
        if attr.lower() in URL_ATTRS and attr.lower() != "srcset" and value:
            return urllib.parse.urljoin(base_url, value)
        return clean_string(value)
    if element.name == "img":
        return clean_string(element.get("alt") or "")
    if element.name in ("input", "select", "textarea"):
        return clean_string(element.get("value") or "")
    return clean_string(element.get_text())


def is_disabled(element):
    classes = element.get("class") or []
    return element.has_attr("disabled") or element.get("aria-disabled") == "true" or any(re.search(r"(^|-)disabled$", c) for c in classes)


def run_dom(config, limits):
    try:
        from bs4 import BeautifulSoup
    except ImportError:
        sys.exit("Page scraping needs BeautifulSoup. Install it with:  pip install beautifulsoup4")
    dom = config["dom"]
    pagination = dom["pagination"]
    ptype = pagination["type"]
    if ptype == "scroll":
        log("Note: infinite scrolling needs a real browser; only the first page is read.")
    if ptype == "url-list":
        urls = list(pagination.get("urls") or [])
        max_pages = min(len(urls), limits["maxRequests"])
    else:
        urls = [dom["pageUrl"]]
        max_pages = 1 if ptype in ("none", "scroll") else min(pagination["maxPages"], limits["maxRequests"])
    dedupe = Deduplicator(config["dedupe"] if config["dedupe"]["mode"] != "none" else {"mode": "record"})
    stats = {"requests": 0, "failed": 0, "duplicates": 0, "pages": 0}
    records, stop_reason, without_new, index = [], None, 0, 0
    wait = max(pagination.get("waitMs", 0), limits["delayMs"]) / 1000
    headers = dict(HEADERS)
    headers.setdefault("Accept", "text/html,application/xhtml+xml")

    while index < max_pages:
        url = urls[index] if ptype == "url-list" else urls[-1]
        status, response_headers, raw = http(url, "GET", headers, None, limits["timeoutMs"] / 1000)
        stats["requests"] += 1
        if status >= 400:
            stats["failed"] += 1
            if ptype != "url-list":
                stop_reason = f"HTTP {status} for {url}"
                break
            log(f"Skipped {url}: HTTP {status}")
        else:
            soup = BeautifulSoup(raw, "html.parser")
            items = soup.select(dom["itemSelector"])
            new = 0
            for item in items:
                if len(records) >= limits["maxRecords"]:
                    break
                record = {f["name"]: read_field(item, f["selector"], url) for f in dom["fields"]}
                if dedupe.is_duplicate(record):
                    stats["duplicates"] += 1
                    continue
                records.append(record)
                new += 1
            stats["pages"] += 1
            log(f"Page {stats['pages']}: {len(items)} items ({new} new).")
            if ptype != "url-list":
                if stats["pages"] == 1 and not items:
                    stop_reason = "No items matched the selector. If the page builds its content with JavaScript, a browser-based scraper is needed."
                    break
                without_new = 0 if new else without_new + 1
                if without_new >= 2:
                    stop_reason = "Two pages in a row produced no new records - stopping."
                    break
            if len(records) >= limits["maxRecords"]:
                stop_reason = f"Reached the maximum of {limits['maxRecords']} records."
                break
            if ptype == "next-click":
                control = soup.select_one(pagination.get("nextSelector") or "")
                if control is None or is_disabled(control):
                    stop_reason = "No enabled next-page link - reached the last page."
                    break
                link = control if control.name == "a" else control.find_parent("a")
                href = link.get("href") if link is not None else None
                if not href or href.startswith(("javascript:", "#")):
                    stop_reason = "The next button isn't a normal link (it runs JavaScript), so it can't be followed without a browser."
                    break
                urls.append(urllib.parse.urljoin(url, href))
            elif ptype == "url-param":
                next_value = pagination["start"] + (index + 1) * pagination["increment"]
                urls.append(set_query(dom["pageUrl"], pagination["param"], encode_value(next_value)))
        index += 1
        if index < max_pages:
            time.sleep(wait)
    if stop_reason is None:
        stop_reason = f"Visited {index} URLs." if ptype == "url-list" else "Page extracted." if max_pages == 1 else f"Reached the maximum of {max_pages} pages."
    return records, stats, stop_reason


# ---------------------------------------------------------------- output

def schema_type(values):
    kinds = {("array" if isinstance(v, list) else "object" if isinstance(v, dict) else "boolean" if isinstance(v, bool) else "number" if isinstance(v, (int, float)) else "string") for v in values if v is not None}
    return "null" if not kinds else kinds.pop() if len(kinds) == 1 else "mixed"


def write_output(records, raw_count, stats, stop_reason, config, selections, path, fmt):
    if fmt == "csv":
        columns = list(dict.fromkeys(k for r in records for k in r))
        with open(path, "w", newline="", encoding="utf-8-sig") as handle:
            writer = csv.writer(handle)
            writer.writerow(columns)
            for r in records:
                writer.writerow(["" if r.get(c) is None else json.dumps(r[c], ensure_ascii=False) if isinstance(r.get(c), (dict, list)) else r.get(c) for c in columns])
        return
    with open(path, "w", encoding="utf-8") as handle:
        if fmt == "ndjson":
            for r in records:
                handle.write(json.dumps(r, ensure_ascii=False) + "\n")
            return
        if fmt == "records":
            json.dump(records, handle, ensure_ascii=False, indent=2)
            return
        api = config.get("api") or {}
        envelope = {
            "metadata": {
                "tool": TOOL,
                "version": "0.2.0",
                "sourceWebsite": config["sourceOrigin"],
                "extractionDate": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                "recordCount": len(records),
                "sourceType": "API" if config["mode"] == "api" else "DOM",
                "responseFormat": (api.get("responseFormat") or "html").upper(),
                "generatedBy": "Python export",
            },
            "configuration": {
                "endpoint": api.get("endpointTemplate") or (config.get("dom") or {}).get("pageUrl"),
                "method": (api.get("request") or {}).get("method", "GET"),
                "paginationType": (api.get("pagination") or (config.get("dom") or {}).get("pagination") or {}).get("type"),
                "requestsCompleted": stats["requests"],
                "requestsFailed": stats["failed"],
                "stopReason": stop_reason,
            },
            "schema": {"fields": [{"name": s["outputName"], "sourcePath": s["path"], "type": schema_type([r.get(s["outputName"]) for r in records])} for s in selections]},
            "records": records,
            "warnings": [] if len(records) == raw_count else [f"{raw_count - len(records)} record(s) were removed by filters."],
        }
        json.dump(envelope, handle, ensure_ascii=False, indent=2)


def main():
    host = re.sub(r"[^a-z0-9]+", "-", urllib.parse.urlsplit(CONFIG["sourceOrigin"]).hostname or "export").strip("-")
    parser = argparse.ArgumentParser(description=f"{TOOL} scraper for {CONFIG['sourceOrigin']}")
    parser.add_argument("-o", "--output", help="output file (default: website-data-scout-<site>-<date>.<ext>)")
    parser.add_argument("--format", choices=["json", "records", "csv", "ndjson"], default="json", help="json = metadata envelope; records = plain array")
    parser.add_argument("--max-requests", type=int, default=CONFIG["limits"]["maxRequests"])
    parser.add_argument("--max-records", type=int, default=CONFIG["limits"]["maxRecords"])
    parser.add_argument("--delay", type=float, default=CONFIG["limits"]["delayMs"] / 1000, help="seconds between requests (be polite)")
    args = parser.parse_args()
    limits = dict(CONFIG["limits"], maxRequests=args.max_requests, maxRecords=args.max_records, delayMs=max(0, args.delay) * 1000)

    runner = run_api if CONFIG["mode"] == "api" else run_dom
    raw_records, stats, stop_reason = runner(CONFIG, limits)
    selections = CONFIG["fields"] or default_selections(raw_records)
    records = apply_rules(normalise(raw_records, selections), CONFIG.get("transforms"), CONFIG.get("filters"))
    ext = {"json": "json", "records": "json", "csv": "csv", "ndjson": "ndjson"}[args.format]
    path = args.output or f"website-data-scout-{host}-{datetime.now().date().isoformat()}.{ext}"
    write_output(records, len(raw_records), stats, stop_reason, CONFIG, selections, path, args.format)
    log(f"{stop_reason}\nSaved {len(records)} records to {path}")


if __name__ == "__main__":
    main()
