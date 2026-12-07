from __future__ import annotations

from pydantic import BaseModel, Field, StringConstraints, model_validator
from typing import Annotated

ProductId = Annotated[str, StringConstraints(min_length=1, max_length=100)]


class FeedCandidate(BaseModel):
    product_id: ProductId
    category: str = Field(min_length=1, max_length=80)
    price_minor: int = Field(gt=0)
    available_quantity: int = Field(ge=0)
    relevance_score: int = Field(default=0, ge=0, le=100)
    popularity_score: int = Field(default=0, ge=0, le=100)
    age_days: int = Field(default=3650, ge=0, le=3650)


class FeedRankInput(BaseModel):
    candidates: list[FeedCandidate] = Field(min_length=1, max_length=500)
    category: str | None = Field(default=None, min_length=1, max_length=80)
    include_out_of_stock: bool = False
    limit: int = Field(default=50, ge=1, le=100)

    @model_validator(mode="after")
    def unique_product_ids(self) -> "FeedRankInput":
        product_ids = [candidate.product_id for candidate in self.candidates]
        if len(product_ids) != len(set(product_ids)):
            raise ValueError("candidate product_id values must be unique")
        return self


class RankedProduct(BaseModel):
    product_id: str
    category: str
    price_minor: int
    available_quantity: int
    score_bps: int
    rank: int


class FeedRankResult(BaseModel):
    returned: int
    ranking_version: str
    items: list[RankedProduct]


def _score(candidate: FeedCandidate) -> int:
    availability = 100 if candidate.available_quantity > 0 else 0
    freshness = 100 - (candidate.age_days * 100 // 3650)
    # Fixed integer weights: relevance 50%, popularity 20%, stock 20%, freshness 10%.
    return (
        candidate.relevance_score * 50
        + candidate.popularity_score * 20
        + availability * 20
        + freshness * 10
    )


def rank_feed(request: FeedRankInput) -> FeedRankResult:
    """Rank supplied candidates deterministically; it does not fetch or mutate catalog data."""
    candidates = [
        candidate
        for candidate in request.candidates
        if (request.category is None or candidate.category.casefold() == request.category.casefold())
        and (request.include_out_of_stock or candidate.available_quantity > 0)
    ]

    ordered = sorted(
        candidates,
        key=lambda candidate: (
            -_score(candidate),
            -candidate.available_quantity,
            candidate.price_minor,
            candidate.product_id,
        ),
    )[: request.limit]

    items = [
        RankedProduct(
            product_id=candidate.product_id,
            category=candidate.category,
            price_minor=candidate.price_minor,
            available_quantity=candidate.available_quantity,
            score_bps=_score(candidate),
            rank=index,
        )
        for index, candidate in enumerate(ordered, start=1)
    ]
    return FeedRankResult(
        returned=len(items),
        ranking_version="weighted-v1",
        items=items,
    )
