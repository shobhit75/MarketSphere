import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.pricing import PriceQuoteInput, calculate_quote

client = TestClient(app)


def test_quote_uses_integer_minor_units_and_deterministic_discount_rounding() -> None:
    request = PriceQuoteInput.model_validate(
        {
            "currency": "INR",
            "lines": [
                {"sku_id": "sku-1", "unit_price_minor": 1999, "quantity": 2},
                {"sku_id": "sku-2", "unit_price_minor": 1000, "quantity": 1},
            ],
            "discount_bps": 1000,
            "shipping_minor": 250,
        }
    )

    quote = calculate_quote(request)

    assert quote.subtotal_minor == 4998
    assert quote.discount_minor == 499
    assert quote.shipping_minor == 250
    assert quote.total_minor == 4749
    assert quote.lines[0].discount_minor == 399
    assert quote.quote_id == calculate_quote(request).quote_id


def test_quote_id_changes_when_inputs_change() -> None:
    first = PriceQuoteInput.model_validate(
        {"currency": "INR", "lines": [{"sku_id": "sku-1", "unit_price_minor": 100, "quantity": 1}]}
    )
    second = PriceQuoteInput.model_validate(
        {"currency": "INR", "lines": [{"sku_id": "sku-1", "unit_price_minor": 101, "quantity": 1}]}
    )

    assert calculate_quote(first).quote_id != calculate_quote(second).quote_id


def test_quote_rejects_duplicate_skus_and_invalid_currency() -> None:
    with pytest.raises(ValueError):
        PriceQuoteInput.model_validate(
            {
                "currency": "INR",
                "lines": [
                    {"sku_id": "sku-1", "unit_price_minor": 100, "quantity": 1},
                    {"sku_id": "sku-1", "unit_price_minor": 100, "quantity": 2},
                ],
            }
        )

    response = client.post(
        "/pricing/quote",
        json={"currency": "rupees", "lines": [{"sku_id": "sku-1", "unit_price_minor": 100, "quantity": 1}]},
    )
    assert response.status_code == 422


def test_quote_rejects_subtotal_over_signed_bigint_limit() -> None:
    response = client.post(
        "/pricing/quote",
        json={
            "currency": "INR",
            "lines": [{"sku_id": "sku-1", "unit_price_minor": 9223372036854775807, "quantity": 2}],
            "discount_bps": 10000,
        },
    )

    assert response.status_code == 422
    assert "subtotal exceeds" in response.json()["detail"]
