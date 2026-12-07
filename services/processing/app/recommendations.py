from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, model_validator

ProductId = Annotated[str, StringConstraints(min_length=1, max_length=100)]


class RecommendationCandidate(BaseModel):
    product_id: ProductId
    category: str = Field(min_length=1, max_length=80)
    price_minor: int = Field(gt=0)
    available_quantity: int = Field(ge=0)
    popularity_score: int = Field(default=0, ge=0, le=100)


class RecommendationInput(BaseModel):
    candidates: list[RecommendationCandidate] = Field(min_length=1, max_length=500)
    preferred_categories: list[str] = Field(default_factory=list, max_length=20)
    recently_viewed_categories: list[str] = Field(default_factory=list, max_length=20)
    excluded_product_ids: list[str] = Field(default_factory=list, max_length=100)
    max_price_minor: int | None = Field(default=None, gt=0)
    limit: int = Field(default=20, ge=1, le=100)

    @model_validator(mode="after")
    def validate_unique_product_ids(self) -> "RecommendationInput":
        ids = [candidate.product_id for candidate in self.candidates]
        if len(ids) != len(set(ids)):
            raise ValueError("candidate product_id values must be unique")
        return self


class RecommendedProduct(BaseModel):
    product_id: str
    category: str
    price_minor: int
    available_quantity: int
    score_bps: int
    rank: int
    reason: str


class RecommendationResult(BaseModel):
    returned: int
    fallback_used: bool
    ranking_version: str
    items: list[RecommendedProduct]


def _normalized(values: list[str]) -> set[str]:
    return {value.strip().casefold() for value in values if value.strip()}


def _personalized_score(candidate: RecommendationCandidate, preferred: set[str], recent: set[str]) -> int:
    category = candidate.category.casefold()
    preferred_match = 100 if category in preferred else 0
    recent_match = 100 if category in recent else 0
    availability = 100 if candidate.available_quantity > 0 else 0
    return (
        preferred_match * 40
        + recent_match * 30
        + candidate.popularity_score * 20
        + availability * 10
    )


def _fallback_score(candidate: RecommendationCandidate) -> int:
    availability = 100 if candidate.available_quantity > 0 else 0
    return candidate.popularity_score * 80 + availability * 20


def recommend(request: RecommendationInput) -> RecommendationResult:
    """Rank caller-provided candidates; hard filters are applied before personalization/fallback."""
    excluded = set(request.excluded_product_ids)
    eligible = [
        candidate
        for candidate in request.candidates
        if candidate.product_id not in excluded
        and candidate.available_quantity > 0
        and (request.max_price_minor is None or candidate.price_minor <= request.max_price_minor)
    ]

    preferred = _normalized(request.preferred_categories)
    recent = _normalized(request.recently_viewed_categories)
    has_profile_match = any(
        candidate.category.casefold() in preferred or candidate.category.casefold() in recent
        for candidate in eligible
    )
    fallback_used = not has_profile_match

    if fallback_used:
        ordered = sorted(
            eligible,
            key=lambda candidate: (
                -_fallback_score(candidate),
                -candidate.available_quantity,
                candidate.price_minor,
                candidate.product_id,
            ),
        )
        version = "popular-availability-fallback-v1"
    else:
        ordered = sorted(
            eligible,
            key=lambda candidate: (
                -_personalized_score(candidate, preferred, recent),
                -candidate.available_quantity,
                candidate.price_minor,
                candidate.product_id,
            ),
        )
        version = "category-affinity-v1"

    items: list[RecommendedProduct] = []
    for index, candidate in enumerate(ordered[: request.limit], start=1):
        if fallback_used:
            score = _fallback_score(candidate)
            reason = "popular_and_in_stock_fallback"
        else:
            score = _personalized_score(candidate, preferred, recent)
            matched = []
            if candidate.category.casefold() in preferred:
                matched.append("preferred_category")
            if candidate.category.casefold() in recent:
                matched.append("recently_viewed_category")
            matched.append("popularity_and_availability")
            reason = "+".join(matched)

        items.append(
            RecommendedProduct(
                product_id=candidate.product_id,
                category=candidate.category,
                price_minor=candidate.price_minor,
                available_quantity=candidate.available_quantity,
                score_bps=score,
                rank=index,
                reason=reason,
            )
        )

    return RecommendationResult(
        returned=len(items),
        fallback_used=fallback_used,
        ranking_version=version,
        items=items,
    )
