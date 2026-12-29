from __future__ import annotations

import calendar
import re
from dataclasses import dataclass
from datetime import date
from typing import Literal, Optional

from app.schemas.grocery import DateLabelType, ExpiryParseResponse

_MONTHS = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}

# Order matters: more specific labels first
_LABEL_PATTERNS: list[tuple[DateLabelType, re.Pattern[str]]] = [
    ("BEST_BEFORE", re.compile(r"\b(?:BEST\s*BEFORE(?:\s*END)?|B\.?\s*B\.?\s*E\.?|BBE|BB)\b", re.IGNORECASE)),
    ("USE_BY", re.compile(r"\b(?:USE\s*BY|USE\s*BEFORE|CONSUME\s*BEFORE)\b", re.IGNORECASE)),
    ("EXP", re.compile(r"\b(?:EXP(?:IRY)?(?:\s*DATE)?|EXPIRE[SD]?|VALID\s*THRU|SELL\s*BY)\b", re.IGNORECASE)),
    ("MFD", re.compile(r"\b(?:MFD|MFG|MANUFACTUR(?:ED|ING)(?:\s*DATE)?|PKD|PACKED(?:\s*ON)?|PROD(?:UCTION)?)\b", re.IGNORECASE)),
]


@dataclass
class _ExtractedCandidate:
    parsed_date: date
    precision: Literal["day", "month"]
    ambiguous: bool
    alternatives: list[date]
    start_pos: int
    end_pos: int


def _normalize_year(year: int) -> int:
    if year < 100:
        return 2000 + year
    return year


def _safe_date(year: int, month: int, day: int) -> Optional[date]:
    year = _normalize_year(year)
    if not (2000 <= year <= 2099 and 1 <= month <= 12):
        return None
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _last_day_of_month(year: int, month: int) -> Optional[date]:
    year = _normalize_year(year)
    if not (2000 <= year <= 2099 and 1 <= month <= 12):
        return None
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, last_day)


def _clean_ocr_numeric_noise(text: str) -> str:
    """Fix common OCR digit/letter confusions only near separators/digits."""
    # e.g. "15/O8/2026" -> "15/08/2026", "2O26" -> "2026"
    cleaned = text
    cleaned = re.sub(r"(?<=\d)[Oo](?=\d|[./-])|(?<=[./-])[Oo](?=\d)", "0", cleaned)
    cleaned = re.sub(r"(?<=\d)[Il|](?=\d|[./-])|(?<=[./-])[Il|](?=\d)", "1", cleaned)
    return cleaned


def _extract_candidates(text: str) -> list[_ExtractedCandidate]:
    """Find valid calendar dates in text without accepting invalid dates like 31/02/2026."""
    candidates: list[_ExtractedCandidate] = []
    used_spans: list[tuple[int, int]] = []

    def overlaps(s: int, e: int) -> bool:
        return any(not (e <= us or s >= ue) for us, ue in used_spans)

    # 1. ISO YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
    for m in re.finditer(r"\b(20\d{2})[/.\-\s](\d{1,2})[/.\-\s](\d{1,2})\b", text):
        if overlaps(m.start(), m.end()):
            continue
        d = _safe_date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        if d:
            used_spans.append((m.start(), m.end()))
            candidates.append(_ExtractedCandidate(d, "day", False, [], m.start(), m.end()))

    # 2. DD MMM YYYY or DD-MMM-YY or DD MMM YY (e.g. 15 JAN 2027, 05-MAR-26)
    month_names_re = "|".join(_MONTHS.keys())
    for m in re.finditer(
        rf"\b(\d{{1,2}})[\s./\-]*({month_names_re})[\s.,/\-]*(\d{{2,4}})\b",
        text,
        re.IGNORECASE,
    ):
        if overlaps(m.start(), m.end()):
            continue
        month_num = _MONTHS[m.group(2).lower()]
        d = _safe_date(int(m.group(3)), month_num, int(m.group(1)))
        if d:
            used_spans.append((m.start(), m.end()))
            candidates.append(_ExtractedCandidate(d, "day", False, [], m.start(), m.end()))

    # 3. MMM DD YYYY (e.g. JAN 15, 2027)
    for m in re.finditer(
        rf"\b({month_names_re})[\s.,/\-]+(\d{{1,2}})(?:st|nd|rd|th)?[\s.,/\-]+(\d{{2,4}})\b",
        text,
        re.IGNORECASE,
    ):
        if overlaps(m.start(), m.end()):
            continue
        month_num = _MONTHS[m.group(1).lower()]
        d = _safe_date(int(m.group(3)), month_num, int(m.group(2)))
        if d:
            used_spans.append((m.start(), m.end()))
            candidates.append(_ExtractedCandidate(d, "day", False, [], m.start(), m.end()))

    # 4. DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, DD/MM/YY (or MM/DD when first > 12 invalid)
    for m in re.finditer(r"\b(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})\b", text):
        if overlaps(m.start(), m.end()):
            continue
        p1, p2, yr = int(m.group(1)), int(m.group(2)), int(m.group(3))
        d_dmy = _safe_date(yr, p2, p1)
        d_mdy = _safe_date(yr, p1, p2)

        if d_dmy and d_mdy and d_dmy != d_mdy:
            # Both valid (e.g. 04/05/2026) — default DMY (most global packaging) but flag ambiguous!
            used_spans.append((m.start(), m.end()))
            candidates.append(_ExtractedCandidate(d_dmy, "day", True, [d_mdy], m.start(), m.end()))
        elif d_dmy:
            used_spans.append((m.start(), m.end()))
            candidates.append(_ExtractedCandidate(d_dmy, "day", False, [], m.start(), m.end()))
        elif d_mdy:
            used_spans.append((m.start(), m.end()))
            candidates.append(_ExtractedCandidate(d_mdy, "day", False, [], m.start(), m.end()))

    # 5. MMM YYYY / MMM YY (e.g. DEC 2026, MAR 27)
    for m in re.finditer(
        rf"\b({month_names_re})[\s.,/\-]+(\d{{2,4}})\b",
        text,
        re.IGNORECASE,
    ):
        if overlaps(m.start(), m.end()):
            continue
        yr = int(m.group(2))
        if yr < 100 and not (20 <= yr <= 50):
            continue
        month_num = _MONTHS[m.group(1).lower()]
        d = _last_day_of_month(yr, month_num)
        if d:
            used_spans.append((m.start(), m.end()))
            candidates.append(_ExtractedCandidate(d, "month", False, [], m.start(), m.end()))

    # 6. MM/YYYY or MM-YYYY or MM/YY (only realistic 2020-2049 years for 2-digit)
    for m in re.finditer(r"\b(\d{1,2})[/.\-](\d{2,4})\b", text):
        if overlaps(m.start(), m.end()):
            continue
        month_num, yr = int(m.group(1)), int(m.group(2))
        if yr < 100 and not (20 <= yr <= 50):
            continue
        if 100 <= yr < 2000:
            continue
        d = _last_day_of_month(yr, month_num)
        if d:
            used_spans.append((m.start(), m.end()))
            candidates.append(_ExtractedCandidate(d, "month", False, [], m.start(), m.end()))

    candidates.sort(key=lambda c: c.start_pos)
    return candidates


def _find_label_hits(text: str) -> list[tuple[DateLabelType, int, int]]:
    hits: list[tuple[DateLabelType, int, int]] = []
    for label_type, pattern in _LABEL_PATTERNS:
        for m in pattern.finditer(text):
            hits.append((label_type, m.start(), m.end()))
    hits.sort(key=lambda h: h[1])
    return hits


def parse_expiry_text(raw_text: str) -> ExpiryParseResponse:
    """Interpret package OCR text for EXP, Best Before, Use By, and MFD labels without guessing."""
    cleaned = _clean_ocr_numeric_noise(raw_text.strip())
    if not cleaned:
        return ExpiryParseResponse(
            raw_text=raw_text,
            confidence="none",
            needs_confirmation=True,
            precision="none",
            message="No readable text captured. Please rescan or select the expiry date manually.",
        )

    candidates = _extract_candidates(cleaned)
    label_hits = _find_label_hits(cleaned)

    if not candidates:
        detected_label = label_hits[0][0] if label_hits else "UNKNOWN"
        return ExpiryParseResponse(
            raw_text=raw_text,
            label_type=detected_label,
            confidence="none",
            needs_confirmation=True,
            precision="none",
            message=(
                "Could not find a valid date in the scanned text. "
                "Please rescan closer to the label or enter the expiry date manually."
            ),
        )

    # Associate each candidate with the closest preceding label within 40 chars (or same line)
    expiry_pairs: list[tuple[DateLabelType, _ExtractedCandidate]] = []
    mfd_pairs: list[_ExtractedCandidate] = []
    unlabeled: list[_ExtractedCandidate] = []

    for cand in candidates:
        best_label: Optional[DateLabelType] = None
        best_dist = 999
        for lbl, l_start, l_end in label_hits:
            if l_end <= cand.start_pos:
                dist = cand.start_pos - l_end
                # Ensure no newline-separated unrelated label far away
                between = cleaned[l_end:cand.start_pos]
                if dist <= 35 and "\n\n" not in between:
                    if dist < best_dist:
                        best_dist = dist
                        best_label = lbl
        if best_label in ("EXP", "BEST_BEFORE", "USE_BY"):
            expiry_pairs.append((best_label, cand))
        elif best_label == "MFD":
            mfd_pairs.append(cand)
        else:
            unlabeled.append(cand)

    # Case A: Explicit expiry label (EXP / BEST_BEFORE / USE_BY) found!
    if expiry_pairs:
        label_type, chosen = expiry_pairs[0]
        mfd_date = mfd_pairs[0].parsed_date if mfd_pairs else None
        all_candidates = [chosen.parsed_date] + chosen.alternatives

        if chosen.precision == "month":
            return ExpiryParseResponse(
                raw_text=raw_text,
                expiry_date=chosen.parsed_date,
                manufactured_date=mfd_date,
                label_type=label_type,
                confidence="medium",
                needs_confirmation=True,
                precision="month",
                candidates=all_candidates,
                message=(
                    f"Detected {label_type.replace('_', ' ')} month/year (defaulted to end of month: "
                    f"{chosen.parsed_date.isoformat()}). Please confirm."
                ),
            )

        if chosen.ambiguous:
            return ExpiryParseResponse(
                raw_text=raw_text,
                expiry_date=chosen.parsed_date,
                manufactured_date=mfd_date,
                label_type=label_type,
                confidence="medium",
                needs_confirmation=True,
                precision="day",
                candidates=all_candidates,
                message=(
                    f"Detected {label_type.replace('_', ' ')} date {chosen.parsed_date.isoformat()}, "
                    "but day/month order could be ambiguous. Please confirm."
                ),
            )

        return ExpiryParseResponse(
            raw_text=raw_text,
            expiry_date=chosen.parsed_date,
            manufactured_date=mfd_date,
            label_type=label_type,
            confidence="high",
            needs_confirmation=False,
            precision="day",
            candidates=all_candidates,
            message=f"Detected {label_type.replace('_', ' ')} date: {chosen.parsed_date.isoformat()}.",
        )

    # Case B: Only MFD (Manufacturing/Packed Date) was found — DO NOT guess expiry date!
    if mfd_pairs and not unlabeled:
        mfd_cand = mfd_pairs[0]
        return ExpiryParseResponse(
            raw_text=raw_text,
            expiry_date=None,
            manufactured_date=mfd_cand.parsed_date,
            label_type="MFD",
            confidence="low",
            needs_confirmation=True,
            precision=mfd_cand.precision,
            candidates=[],
            message=(
                f"Detected Manufacturing/Packed date (MFD: {mfd_cand.parsed_date.isoformat()}), "
                "not an expiry date. Please scan the EXP/Best Before side or enter the expiry date."
            ),
        )

    # Case C: MFD + an unlabeled second date (often MFD followed by EXP, or expiry without prefix)
    if mfd_pairs and unlabeled:
        # Pick the later date as likely expiry, but require user confirmation!
        mfd_cand = mfd_pairs[0]
        later = max(unlabeled, key=lambda c: c.parsed_date)
        if later.parsed_date > mfd_cand.parsed_date:
            return ExpiryParseResponse(
                raw_text=raw_text,
                expiry_date=later.parsed_date,
                manufactured_date=mfd_cand.parsed_date,
                label_type="UNKNOWN",
                confidence="low",
                needs_confirmation=True,
                precision=later.precision,
                candidates=[c.parsed_date for c in unlabeled],
                message=(
                    f"Found MFD ({mfd_cand.parsed_date.isoformat()}) and another date ({later.parsed_date.isoformat()}). "
                    "Please confirm this is the expiry date."
                ),
            )

    # Case D: Unlabeled date(s) without EXP/BB/MFD prefix — do not assume certainty
    if len(unlabeled) == 1:
        cand = unlabeled[0]
        all_cand = [cand.parsed_date] + cand.alternatives
        return ExpiryParseResponse(
            raw_text=raw_text,
            expiry_date=cand.parsed_date,
            label_type="UNKNOWN",
            confidence="medium" if cand.precision == "day" and not cand.ambiguous else "low",
            needs_confirmation=True,
            precision=cand.precision,
            candidates=all_cand,
            message=(
                f"Found date {cand.parsed_date.isoformat()} without an EXP/Best Before label. "
                "Please confirm it is the expiry date."
            ),
        )

    # Multiple unlabeled dates (often MFD + EXP printed without text labels) -> pick latest as suggestion, ask confirmation
    sorted_dates = sorted(unlabeled, key=lambda c: c.parsed_date)
    earliest = sorted_dates[0]
    latest = sorted_dates[-1]
    return ExpiryParseResponse(
        raw_text=raw_text,
        expiry_date=latest.parsed_date,
        manufactured_date=earliest.parsed_date if earliest.parsed_date < latest.parsed_date else None,
        label_type="UNKNOWN",
        confidence="low",
        needs_confirmation=True,
        precision=latest.precision,
        candidates=[c.parsed_date for c in sorted_dates],
        message=(
            f"Multiple unlabeled dates detected ({', '.join(c.parsed_date.isoformat() for c in sorted_dates)}). "
            "Please confirm the actual expiry date."
        ),
    )
