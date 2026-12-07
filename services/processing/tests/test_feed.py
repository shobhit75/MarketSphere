import pytest
from fastapi.testclient import TestClient

from app.feed import FeedRankInput, rank_feed
from app.main import app

client = TestClient(app)


def test_feed_uses_fixed_weighted_score_and_stable_tie_breaks() -> None:
    request = FeedRankInput.model_validate(
        {
            "candidates": [
                {
                    "product_id": "p-2",
                    "category": "books",
                    "price_minor": 1000,
                    "available_quantity": 1,
                    "relevance_score": 100,
                    "popularity_score": 0,
                    "age_days": 3650,
                },
                {
                    "product_id": "p-1",
                    "category": "books",
                    "price_minor": 900,
                    "available_quantity": 5,
                    "relevance_score": 90,
                    "popularity_score": 50,
                    "age_days": 365,
                },
                {
                    "product_id": "p-3",
                    "category": "books",
                    "price_minor": 500,
                    "available_quantity": 0,
                    "relevance_score": 100,
                    "popularity_score": 100,
                    "age_days": 0,
                },
            ]
        }
    )

    result = rank_feed(request)

    assert result.ranking_version == "weighted-v1"
    assert [item.product_id for item in result.items] == ["p-1", "p-2"]
    assert [item.score_bps for item in result.items] == [8400, 7000]
    assert result.items[0].rank == 1


def test_feed_filters_category_case_insensitively_and_can_include_oos() -> None:
    response = client.post(
        "/feed/rank",
        json={
            "category": "BOOKS",
            "include_out_of_stock": True,
            "candidates": [
                {"product_id": "book", "category": "books", "price_minor": 500, "available_quantity": 0},
                {"product_id": "toy", "category": "toys", "price_minor": 200, "available_quantity": 5},
            ],
        },
    )

    assert response.status_code == 200
    assert response.json()["returned"] == 1
    assert response.json()["items"][0]["product_id"] == "book"
    assert response.json()["items"][0]["score_bps"] == 0


def test_feed_rejects_duplicate_product_ids() -> None:
    with pytest.raises(ValueError):
        FeedRankInput.model_validate(
            {
                "candidates": [
                    {"product_id": "same", "category": "books", "price_minor": 100, "available_quantity": 1},
                    {"product_id": "same", "category": "toys", "price_minor": 200, "available_quantity": 1},
                ]
            }
        )


def test_feed_validates_candidate_bounds() -> None:
    response = client.post(
        "/feed/rank",
        json={
            "candidates": [
                {"product_id": "bad", "category": "books", "price_minor": 0, "available_quantity": 1}
            ]
        },
    )

    assert response.status_code == 422
