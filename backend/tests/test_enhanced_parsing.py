"""Unit tests for enhanced offer field extraction and missing-field detection."""

from app.services.documents import _parsed_fields


def test_parsed_fields_extracts_rich_offer_metadata() -> None:
    text = (
        "Employer: Acme Robotics Pvt Ltd\n"
        "From: hr@acmerobotics.example\n"
        "Candidate Name: Priya Sharma\n"
        "Designation: Senior Backend Engineer\n"
        "Issue Date: 2026-04-10\n"
        "Joining Date: 2026-05-15\n"
        "Base Salary: INR 24,00,000 per annum\n"
        "Performance Bonus: INR 2,00,000\n"
        "Joining Bonus: INR 1,00,000\n"
        "Equity: 1,500 RSUs over 4 years\n"
    )
    parsed = _parsed_fields(text)
    assert parsed["employer"] == "Acme Robotics Pvt Ltd"
    assert parsed["candidate_name"] == "Priya Sharma"
    assert parsed["designation"] == "Senior Backend Engineer"
    assert parsed["issue_date"] == "2026-04-10"
    assert parsed["joining_date"] == "2026-05-15"
    assert parsed["currency"] == "INR"
    assert parsed["base_minor"] == 240000000
    assert parsed["bonus_minor"] == 20000000
    assert parsed["joining_bonus_minor"] == 10000000
    assert "1,500 RSUs" in str(parsed["equity"])
    assert parsed["frequency"] == "ANNUAL"
    assert parsed["missing_fields"] == []


def test_parsed_fields_reports_missing_fields_when_incomplete() -> None:
    parsed = _parsed_fields("Congratulations on your role.")
    missing = parsed["missing_fields"]
    assert isinstance(missing, list)
    assert "base_compensation" in missing
    assert "employer" in missing
