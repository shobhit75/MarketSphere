import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.recommendations import RecommendationInput, recommend

client = TestClient(app)


def test_recommendations_prioritize_preferred_and_recent_categories() -> None:
    request = RecommendationInput.model_validate(
        {
            "preferred_categories": ["Books"],
            "recently_viewed_categories": ["toys"],
            "candidates": [
                {
                    "product_id": "book-1",
                    "category": "books",
                    "price_minor": 1000,
                    "available_quantity": 3,
                    "popularity_score": 50,
                },
                {
                    "product_id": "toy-1",
                    "category": "toys",
                    "price_minor": 900,
                    "available_quantity": 2,
                    "popularity_score": 90,
                },
                {
                    "product_id": "other-1",
                    "category": "other",
                    "price_minor": 500,
                    "available_quantity": 10,
                    "popularity_score": 100,
                },
            ],
        }
    )

    result = recommend(request)

    assert result.fallback_used is False
    assert result.ranking_version == "category-affinity-v1"
    assert [item.product_id for item in result.items] == ["book-1", "toy-1", "other-1"]
    assert [item.score_bps for item in result.items] == [6000, 5800, 3000]
    assert "preferred_category" in result.items[0].reason


def test_recommendations_use_popularity_fallback_when_profile_has_no_match() -> None:
    response = client.post(
        "/recommendations/rank",
        json={
            "preferred_categories": ["music"],
            "recently_viewed_categories": ["games"],
            "candidates": [
                {
                    "product_id": "p-1",
                    "category": "books",
                    "price_minor": 1000,
                    "available_quantity": 5,
                    "popularity_score": 80,
                },
                {
                    "product_id": "p-2",
                    "category": "toys",
                    "price_minor": 1500,
                    "available_quantity": 1,
                    "popularity_score": 100,
                },
            ],
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["fallback_used"] is True
    assert payload["ranking_version"] == "popular-availability-fallback-v1"
    assert payload["items"][0]["product_id"] == "p-2"
    assert payload["items"][0]["score_bps"] == 10000
    assert payload["items"][0]["reason"] == "popular_and_in_stock_fallback"


def test_recommendation_hard_filters_apply_before_fallback() -> None:
    response = client.post(
        "/recommendations/rank",
        json={
            "excluded_product_ids": ["excluded"],
            "max_price_minor": 1000,
            "candidates": [
                {"product_id": "excluded", "category": "books", "price_minor": 500, "available_quantity": 2},
                {"product_id": "too-expensive", "category": "books", "price_minor": 1500, "available_quantity": 2},
                {"product_id": "oos", "category": "books", "price_minor": 500, "available_quantity": 0},
                {"product_id": "eligible", "category": "books", "price_minor": 900, "available_quantity": 1},
            ],
        },
    )

    assert response.status_code == 200
    assert [item["product_id"] for item in response.json()["items"]] == ["eligible"]


def test_recommendation_rejects_duplicate_candidate_ids() -> None:
    with pytest.raises(ValueError):
        RecommendationInput.model_validate(
            {
                "candidates": [
                    {"product_id": "same", "category": "books", "price_minor": 100, "available_quantity": 1},
                    {"product_id": "same", "category": "toys", "price_minor": 200, "available_quantity": 1},
                ]
            }
        )
