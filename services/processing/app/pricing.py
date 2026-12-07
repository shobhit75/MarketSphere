from __future__ import annotations

import hashlib
import json
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, model_validator

CurrencyCode = Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]
PositiveSku = Annotated[str, StringConstraints(min_length=1, max_length=100)]
MAX_MINOR = 9_223_372_036_854_775_807


class PriceLineInput(BaseModel):
    sku_id: PositiveSku
    unit_price_minor: int = Field(gt=0, le=MAX_MINOR)
    quantity: int = Field(ge=1, le=10_000)


class PriceQuoteInput(BaseModel):
    currency: CurrencyCode
    lines: list[PriceLineInput] = Field(min_length=1, max_length=100)
    discount_bps: int = Field(default=0, ge=0, le=10_000)
    shipping_minor: int = Field(default=0, ge=0, le=MAX_MINOR)

    @model_validator(mode="after")
    def unique_skus(self) -> "PriceQuoteInput":
        sku_ids = [line.sku_id for line in self.lines]
        if len(sku_ids) != len(set(sku_ids)):
            raise ValueError("each SKU may appear only once in a quote")
        return self


class PriceLineResult(BaseModel):
    sku_id: str
    quantity: int
    unit_price_minor: int
    subtotal_minor: int
    discount_minor: int
    total_minor: int


class PriceQuoteResult(BaseModel):
    quote_id: str
    currency: str
    lines: list[PriceLineResult]
    subtotal_minor: int
    discount_minor: int
    shipping_minor: int
    total_minor: int


def calculate_quote(request: PriceQuoteInput) -> PriceQuoteResult:
    """Calculate a deterministic integer-minor-unit quote; this function has no I/O."""
    line_results: list[PriceLineResult] = []
    subtotal = 0
    discount = 0

    for line in request.lines:
        line_subtotal = line.unit_price_minor * line.quantity
        line_discount = line_subtotal * request.discount_bps // 10_000
        line_total = line_subtotal - line_discount
        subtotal += line_subtotal
        discount += line_discount
        if subtotal > MAX_MINOR:
            raise ValueError("quote subtotal exceeds the supported 64-bit minor-unit range")
        line_results.append(
            PriceLineResult(
                sku_id=line.sku_id,
                quantity=line.quantity,
                unit_price_minor=line.unit_price_minor,
                subtotal_minor=line_subtotal,
                discount_minor=line_discount,
                total_minor=line_total,
            )
        )

    total = subtotal - discount + request.shipping_minor
    if total > MAX_MINOR:
        raise ValueError("quote total exceeds the supported 64-bit minor-unit range")

    canonical = json.dumps(
        request.model_dump(mode="json"),
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    quote_id = hashlib.sha256(canonical).hexdigest()[:24]

    return PriceQuoteResult(
        quote_id=quote_id,
        currency=request.currency,
        lines=line_results,
        subtotal_minor=subtotal,
        discount_minor=discount,
        shipping_minor=request.shipping_minor,
        total_minor=total,
    )
