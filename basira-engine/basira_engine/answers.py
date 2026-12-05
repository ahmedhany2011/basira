"""Answer normalisation and parsing.

Students type Arabic-Indic digits, different dashes, and unreduced fractions.
Everything here converts a typed answer into a comparable value so the
analyser can compare mathematically instead of comparing strings.
"""
from __future__ import annotations

import re
from fractions import Fraction
from typing import Iterable, Optional

ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩"
EXTENDED_ARABIC_INDIC = "۰۱۲۳۴۵۶۷۸۹"
_DIGIT_TABLE = str.maketrans(
    ARABIC_INDIC + EXTENDED_ARABIC_INDIC,
    "0123456789" + "0123456789",
)

_DASHES = "\u2212\u2013\u2014\u2015\uFE63\uFF0D"
_MULTIPLY = "\u00D7\u2715\u22C5\u00B7\u2217"
_DIVIDE = "\u00F7\u2215\u2044"


class AnswerParseError(ValueError):
    """Raised when a typed answer cannot be understood."""


def normalize_text(text: Optional[str]) -> str:
    """Normalise digits, dashes, operators and spacing."""
    if text is None:
        return ""
    out = str(text).translate(_DIGIT_TABLE)
    for ch in _DASHES:
        out = out.replace(ch, "-")
    for ch in _MULTIPLY:
        out = out.replace(ch, "*")
    for ch in _DIVIDE:
        out = out.replace(ch, "/")
    out = out.replace("\u066B", ".").replace(",", "." if out.count(",") == 1 and "." not in out else "")
    out = out.replace(" ", "").replace("\u00A0", "")
    out = out.replace("=", "")
    return out.strip()


def _strip_noise(text: str) -> str:
    """Drop a leading "x =" or "الجواب:" style prefix, then normalise."""
    raw = str(text or "")
    raw = re.sub(r"^\s*[a-zA-Z]\s*=\s*", "", raw)
    raw = re.sub(r"^\s*(?:الحل|الجواب|الإجابة|answer)\s*[:=]?\s*", "", raw, flags=re.IGNORECASE)
    return normalize_text(raw)


def parse_number(text: Optional[str]) -> Fraction:
    """Parse an integer, decimal or fraction into an exact Fraction."""
    s = _strip_noise(text)
    if not s:
        raise AnswerParseError("empty answer")
    s = s.strip("()")
    if s.startswith("+"):
        s = s[1:]
    m = re.fullmatch(r"(-?\d+(?:\.\d+)?)/(-?\d+(?:\.\d+)?)", s)
    if m:
        num, den = m.group(1), m.group(2)
        if Fraction(den) == 0:
            raise AnswerParseError("division by zero")
        return Fraction(num) / Fraction(den)
    m = re.fullmatch(r"(-?\d+)/(-?\d+)", s)
    if m and Fraction(m.group(2)) == 0:
        raise AnswerParseError("division by zero")
    if re.fullmatch(r"-?\d+(?:\.\d+)?", s):
        return Fraction(s)
    if re.fullmatch(r"-?\d+/\d+", s):
        num, den = s.split("/")
        if Fraction(den) == 0:
            raise AnswerParseError("division by zero")
        return Fraction(num) / Fraction(den)
    raise AnswerParseError(f"cannot read a number from {text!r}")


def format_number(value: Fraction) -> str:
    if value.denominator == 1:
        return str(value.numerator)
    return f"{value.numerator}/{value.denominator}"


# ---------------------------------------------------------------------------
# Single-variable polynomials:  "3x^2 - 2x + 5", "x/2 + 1", "2(x+3)" is NOT
# accepted here (expansion belongs to the student's work, not the answer box).
# ---------------------------------------------------------------------------

_TERM_RE = re.compile(r"([+-]?)([^+-]+)")


def parse_polynomial(text: Optional[str]) -> dict:
    """Parse a one-variable polynomial into {power: Fraction coefficient}."""
    s = _strip_noise(text).replace("*", "")
    if not s:
        raise AnswerParseError("empty answer")
    s = s.strip("()")
    if not s:
        raise AnswerParseError("empty answer")
    if s[0] not in "+-":
        s = "+" + s
    terms = _TERM_RE.findall(s)
    if not terms:
        raise AnswerParseError(f"cannot read an expression from {text!r}")
    joined = "".join(sign + body for sign, body in terms)
    if joined != s:
        raise AnswerParseError(f"cannot read an expression from {text!r}")

    poly: dict = {}
    variable: Optional[str] = None
    for sign, body in terms:
        coef, power, var = _parse_term(body)
        if var is not None:
            if variable is None:
                variable = var
            elif var != variable:
                raise AnswerParseError("more than one variable in the answer")
        if sign == "-":
            coef = -coef
        poly[power] = poly.get(power, Fraction(0)) + coef
    return {p: c for p, c in poly.items() if c != 0}


def _parse_term(body: str):
    """Return (coefficient, power, variable-or-None) for one term body."""
    body = body.strip("()")
    if not body:
        raise AnswerParseError("empty term")
    # constant fraction: 3/4
    m = re.fullmatch(r"(\d+)/(\d+)", body)
    if m:
        if int(m.group(2)) == 0:
            raise AnswerParseError("division by zero")
        return Fraction(int(m.group(1)), int(m.group(2))), 0, None
    # variable over a constant: x/2
    m = re.fullmatch(r"([a-zA-Z])(?:\^(\d+))?/(\d+)", body)
    if m:
        if int(m.group(3)) == 0:
            raise AnswerParseError("division by zero")
        power = int(m.group(2) or 1)
        return Fraction(1, int(m.group(3))), power, m.group(1)
    # coefficient * variable^n / d : 2x/3
    m = re.fullmatch(r"(\d+(?:\.\d+)?)([a-zA-Z])(?:\^(\d+))?/(\d+)", body)
    if m:
        if int(m.group(4)) == 0:
            raise AnswerParseError("division by zero")
        power = int(m.group(3) or 1)
        return Fraction(m.group(1)) / Fraction(m.group(4)), power, m.group(2)
    # coefficient with optional variable and power: 3, 3x, 3x^2, 3.5
    m = re.fullmatch(r"(\d+(?:\.\d+)?)([a-zA-Z])?(?:\^(\d+))?", body)
    if m:
        coef = Fraction(m.group(1))
        if m.group(2) is None:
            if m.group(3) is not None:
                raise AnswerParseError("exponent without a base")
            return coef, 0, None
        power = int(m.group(3) or 1)
        return coef, power, m.group(2)
    # bare variable: x, x^2
    m = re.fullmatch(r"([a-zA-Z])(?:\^(\d+))?", body)
    if m:
        return Fraction(1), int(m.group(2) or 1), m.group(1)
    # parenthesised negative constant
    m = re.fullmatch(r"\((-?\d+)\)", body)
    if m:
        return Fraction(m.group(1)), 0, None
    raise AnswerParseError(f"cannot read the term {body!r}")


def format_polynomial(poly: dict, variable: str = "x") -> str:
    if not poly:
        return "0"
    parts = []
    for power in sorted(poly, reverse=True):
        coef = poly[power]
        if coef == 0:
            continue
        sign = "-" if coef < 0 else "+"
        mag = abs(coef)
        if power == 0:
            body = format_number(mag)
        elif mag.denominator == 1:
            coef_txt = "" if mag == 1 else format_number(mag)
            body = f"{coef_txt}{variable}"
            if power != 1:
                body += f"^{power}"
        else:
            # fractional coefficient: render 1/2 x as "x/2" and 2/3 x as "2x/3"
            coef_txt = "" if mag.numerator == 1 else str(mag.numerator)
            body = f"{coef_txt}{variable}"
            if power != 1:
                body += f"^{power}"
            body += f"/{mag.denominator}"
        parts.append((sign, body))
    if not parts:
        return "0"
    first_sign, first_body = parts[0]
    out = ("-" if first_sign == "-" else "") + first_body
    for sign, body in parts[1:]:
        out += f" {sign} {body}"
    return out


def polynomial_negate(poly: dict) -> dict:
    return {p: -c for p, c in poly.items()}


def parse_power(text: Optional[str]) -> tuple:
    """Parse a single power such as ``a^7`` into ``(base, exponent)``."""
    s = _strip_noise(text).replace("*", "")
    if not s:
        raise AnswerParseError("empty answer")
    m = re.fullmatch(r"([a-zA-Z])(?:\^(\d+))?", s)
    if m:
        return (m.group(1), int(m.group(2) or 1))
    m = re.fullmatch(r"(\d+)\^(\d+)", s)
    if m:
        return (int(m.group(1)), int(m.group(2)))
    raise AnswerParseError(f"cannot read a power from {text!r}")


def parse_choice(text: Optional[str], options: Iterable[dict]) -> str:
    """Resolve a multiple-choice answer to its option key."""
    s = _strip_noise(text).lower()
    if not s:
        raise AnswerParseError("empty answer")
    keys = [str(o.get("key", "")).lower() for o in options]
    if s.strip("().") in keys:
        return s.strip("().")
    for option in options:
        if normalize_text(option.get("text", "")).lower() == s:
            return str(option.get("key", "")).lower()
    raise AnswerParseError(f"choice {text!r} is not one of the options")


def parse_answer(text: Optional[str], answer_type: str, options: Iterable[dict] = ()):
    """Parse a typed answer according to the question's answer type."""
    if answer_type in ("number", "fraction"):
        return parse_number(text)
    if answer_type == "expression":
        return parse_polynomial(text)
    if answer_type == "power":
        return parse_power(text)
    if answer_type == "choice":
        return parse_choice(text, options)
    raise AnswerParseError(f"unknown answer type {answer_type!r}")


def equivalent(first, second) -> bool:
    """Structural equality for parsed answers (Fractions and polynomials)."""
    if isinstance(first, dict) and isinstance(second, dict):
        keys = set(first) | set(second)
        return all(first.get(k, Fraction(0)) == second.get(k, Fraction(0)) for k in keys)
    return first == second


# ---------------------------------------------------------------------------
# Infix evaluation, used to detect left-to-right reading of an expression.
# ---------------------------------------------------------------------------

_TOKEN_RE = re.compile(r"\d+(?:\.\d+)?|[+\-*/^()]")


def _tokenize(expression: str) -> list:
    s = normalize_text(expression)
    tokens = _TOKEN_RE.findall(s)
    if "".join(tokens) != s:
        raise AnswerParseError(f"cannot read the expression {expression!r}")
    return tokens


class _Parser:
    def __init__(self, tokens: list, left_to_right: bool):
        self.tokens = tokens
        self.pos = 0
        self.ltr = left_to_right

    def peek(self):
        return self.tokens[self.pos] if self.pos < len(self.tokens) else None

    def take(self):
        tok = self.peek()
        self.pos += 1
        return tok

    def parse(self) -> Fraction:
        value = self.parse_expression()
        if self.pos != len(self.tokens):
            raise AnswerParseError("trailing tokens")
        return value

    def parse_expression(self) -> Fraction:
        value = self.parse_term()
        while self.peek() in ("+", "-"):
            op = self.take()
            right = self.parse_term()
            value = value + right if op == "+" else value - right
        return value

    def parse_term(self) -> Fraction:
        value = self.parse_power()
        while True:
            tok = self.peek()
            if tok in ("*", "/"):
                op = self.take()
                right = self.parse_power()
                if op == "*":
                    value = value * right
                else:
                    if right == 0:
                        raise AnswerParseError("division by zero")
                    value = value / right
            elif self.ltr and tok in ("+", "-"):
                op = self.take()
                right = self.parse_power()
                value = value + right if op == "+" else value - right
            else:
                break
        return value

    def parse_power(self) -> Fraction:
        base = self.parse_unary()
        if self.peek() == "^":
            self.take()
            exponent = self.parse_power()
            if exponent.denominator != 1:
                raise AnswerParseError("non-integer exponent")
            exp = int(exponent)
            if exp < 0 and base == 0:
                raise AnswerParseError("division by zero")
            return base ** exp
        return base

    def parse_unary(self) -> Fraction:
        tok = self.peek()
        if tok == "-":
            self.take()
            return -self.parse_unary()
        if tok == "+":
            self.take()
            return self.parse_unary()
        if tok == "(":
            self.take()
            value = self.parse_expression()
            if self.peek() != ")":
                raise AnswerParseError("missing closing bracket")
            self.take()
            return value
        if tok is None:
            raise AnswerParseError("unexpected end of expression")
        self.take()
        try:
            return Fraction(tok)
        except (ValueError, ZeroDivisionError):
            raise AnswerParseError(f"unexpected token {tok!r}") from None


def evaluate_infix(expression: str, left_to_right: bool = False) -> Fraction:
    """Evaluate an arithmetic expression exactly, with or without precedence."""
    tokens = _tokenize(expression)
    if not tokens:
        raise AnswerParseError("empty expression")
    return _Parser(tokens, left_to_right=left_to_right).parse()
