"""Coordinate parsing and formatting, matching assets/js/core.js."""
import re

_PATTERN = re.compile(
    r"^([NSEW])?\s*([+-])?\s*(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?(?:\s+(\d+(?:\.\d+)?))?\s*([NSEW])?$", re.I)


def parse_coord(text, is_lat=True):
    """Read decimal degrees, degrees and decimal minutes, or DMS. Raises ValueError with a readable reason."""
    name = "Latitude" if is_lat else "Longitude"
    s = re.sub("[\u2212\u2013\u2014]", "-", str(text).strip())
    s = re.sub("[\u00b0\u00ba\u02da'\u2018\u2019\u2032`\u00b4\"\u201c\u201d\u2033:]", " ", s)
    s = re.sub(r"\b(degrees?|deg|minutes?|min|seconds?|sec)\b\.?", " ", s, flags=re.I).strip()
    m = _PATTERN.match(s)
    if not m or (m[1] and m[6]):
        raise ValueError(f"{name} not understood: {text!r}")
    direction = (m[1] or m[6] or "").upper()
    if direction and (direction in "NS") != is_lat:
        raise ValueError(f"{name} cannot end in {direction}")
    if (m[4] and "." in m[3]) or (m[5] and "." in m[4]):
        raise ValueError(f"{name} mixes decimals with minutes or seconds: {text!r}")
    minutes, seconds = float(m[4] or 0), float(m[5] or 0)
    if minutes >= 60 or seconds >= 60:
        raise ValueError(f"{name} minutes and seconds must be below 60")
    value = float(m[3]) + minutes / 60 + seconds / 3600
    if m[2] == "-" or direction in ("S", "W"):
        value = -value
    limit = 90 if is_lat else 180
    if abs(value) > limit:
        raise ValueError(f"{name} must be within {limit} degrees")
    return value


def format_dms(dd, is_lat=True):
    tenths = round(abs(dd) * 36000)  # tenths of a second, so 59.96" carries over
    letter = ("N" if dd >= 0 else "S") if is_lat else ("E" if dd >= 0 else "W")
    return f"{tenths // 36000:02d}°{tenths % 36000 // 600:02d}'{tenths % 600 / 10:04.1f}\"{letter}"


def format_dd(dd, is_lat=True):
    letter = ("N" if dd >= 0 else "S") if is_lat else ("E" if dd >= 0 else "W")
    return f"{abs(dd):.4f}°{letter}"
