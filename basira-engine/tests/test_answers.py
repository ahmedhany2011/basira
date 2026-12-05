"""Parsing and normalisation of what a student types."""
from fractions import Fraction

import pytest

from basira_engine.answers import (
    AnswerParseError,
    equivalent,
    evaluate_infix,
    format_number,
    format_polynomial,
    parse_answer,
    parse_choice,
    parse_number,
    parse_polynomial,
    parse_power,
)


class TestNumbers:
    def test_integer(self):
        assert parse_number("42") == Fraction(42)

    def test_negative_with_unicode_minus(self):
        assert parse_number("\u22127") == Fraction(-7)

    def test_arabic_indic_digits(self):
        assert parse_number("٤٨") == Fraction(48)

    def test_decimal(self):
        assert parse_number("0.75") == Fraction(3, 4)

    def test_fraction_is_reduced(self):
        assert parse_number("18/12") == Fraction(3, 2)

    def test_leading_variable_prefix_is_ignored(self):
        assert parse_number("x = 8") == Fraction(8)

    def test_division_by_zero_rejected(self):
        with pytest.raises(AnswerParseError):
            parse_number("3/0")

    def test_empty_rejected(self):
        with pytest.raises(AnswerParseError):
            parse_number("   ")

    def test_words_rejected(self):
        with pytest.raises(AnswerParseError):
            parse_number("لا أعرف")

    def test_format_number(self):
        assert format_number(Fraction(7)) == "7"
        assert format_number(Fraction(3, 4)) == "3/4"


class TestPolynomials:
    def test_linear(self):
        assert parse_polynomial("8x - 7") == {1: Fraction(8), 0: Fraction(-7)}

    def test_order_does_not_matter(self):
        assert equivalent(parse_polynomial("-7 + 8x"), parse_polynomial("8x-7"))

    def test_squared_term(self):
        assert parse_polynomial("3x^2 + 3") == {2: Fraction(3), 0: Fraction(3)}

    def test_other_variable_letter(self):
        assert parse_polynomial("5a+5") == {1: Fraction(5), 0: Fraction(5)}

    def test_fractional_coefficient(self):
        assert parse_polynomial("x/2 + 1") == {1: Fraction(1, 2), 0: Fraction(1)}

    def test_zero_is_empty_polynomial(self):
        assert parse_polynomial("0") == {}

    def test_two_variables_rejected(self):
        with pytest.raises(AnswerParseError):
            parse_polynomial("x+y")

    def test_format_round_trip(self):
        for text in ("8x - 7", "3x^2 + 3", "x + 3", "5a + 5", "x/2 + 1", "-x + 4"):
            assert equivalent(
                parse_polynomial(format_polynomial(parse_polynomial(text))), parse_polynomial(text)
            )

    def test_format_spacing(self):
        assert format_polynomial({1: Fraction(8), 0: Fraction(-7)}) == "8x - 7"


class TestPowers:
    def test_symbolic_power(self):
        assert parse_power("a^7") == ("a", 7)

    def test_bare_variable_is_power_one(self):
        assert parse_power("y") == ("y", 1)

    def test_numeric_power(self):
        assert parse_power("2^5") == (2, 5)

    def test_garbage_rejected(self):
        with pytest.raises(AnswerParseError):
            parse_power("a^b")


class TestChoice:
    OPTIONS = ({"key": "a", "text": "2/x"}, {"key": "b", "text": "3/(2x)"})

    def test_key(self):
        assert parse_choice("b", self.OPTIONS) == "b"

    def test_key_with_brackets(self):
        assert parse_choice("(B)", self.OPTIONS) == "b"

    def test_option_text(self):
        assert parse_choice("3/(2x)", self.OPTIONS) == "b"

    def test_unknown_choice(self):
        with pytest.raises(AnswerParseError):
            parse_choice("z", self.OPTIONS)


class TestDispatch:
    def test_parse_answer_by_type(self):
        assert parse_answer("5/6", "fraction") == Fraction(5, 6)
        assert parse_answer("6x", "expression") == {1: Fraction(6)}
        assert parse_answer("x^5", "power") == ("x", 5)
        assert parse_answer("b", "choice", TestChoice.OPTIONS) == "b"

    def test_unknown_type(self):
        with pytest.raises(AnswerParseError):
            parse_answer("1", "telepathy")


class TestInfixEvaluation:
    def test_precedence(self):
        assert evaluate_infix("8 + 2 * 5") == Fraction(18)

    def test_left_to_right(self):
        assert evaluate_infix("8 + 2 * 5", left_to_right=True) == Fraction(50)

    def test_brackets_and_powers(self):
        assert evaluate_infix("3 + 4 * (5 - 2)^2") == Fraction(39)

    def test_fractions(self):
        assert evaluate_infix("1/2 + 1/4 * 2") == Fraction(1)

    def test_unbalanced_brackets(self):
        with pytest.raises(AnswerParseError):
            evaluate_infix("(2 + 3")
