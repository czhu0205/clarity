from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import List, Optional

REPO_ROOT = Path(__file__).resolve().parent.parent
MODEL_CANDIDATES: tuple[Path, ...] = (
    REPO_ROOT / "model" / "model_best.pkl",
    REPO_ROOT / "model" / "API" / "model_best.pkl",
)
META_CANDIDATES: tuple[Path, ...] = (
    REPO_ROOT / "model" / "model_meta.json",
    REPO_ROOT / "model" / "API" / "model_meta.json",
)


def _first_existing(candidates: tuple[Path, ...], fallback: Path) -> Path:
    for path in candidates:
        if path.exists():
            return path
    return fallback


def _parse_origins(raw: str | None) -> List[str]:
    if not raw:
        return ["*"]
    parts = [segment.strip() for segment in raw.split(",")]
    return [p for p in parts if p]


@dataclass(frozen=True)
class Settings:
    environment: str = field(default_factory=lambda: os.environ.get("ENVIRONMENT", "development"))
    app_name: str = field(default_factory=lambda: os.environ.get("APP_NAME", "clarity-ml-api"))
    app_version: str = field(default_factory=lambda: os.environ.get("APP_VERSION", "0.1.0"))
    model_path: Path = field(
        default_factory=lambda: Path(
            os.environ.get(
                "MODEL_PATH",
                str(_first_existing(MODEL_CANDIDATES, MODEL_CANDIDATES[0])),
            )
        )
    )
    model_meta_path: Path = field(
        default_factory=lambda: Path(
            os.environ.get(
                "MODEL_META_PATH",
                str(_first_existing(META_CANDIDATES, META_CANDIDATES[-1])),
            )
        )
    )
    cors_origins: List[str] = field(default_factory=lambda: _parse_origins(os.environ.get("CORS_ORIGINS")))
    api_prefix: str = field(default_factory=lambda: os.environ.get("API_PREFIX", ""))
    supabase_url: Optional[str] = field(default_factory=lambda: os.environ.get("SUPABASE_URL"))
    supabase_service_role_key: Optional[str] = field(
        default_factory=lambda: os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    )
    supabase_anon_key: Optional[str] = field(default_factory=lambda: os.environ.get("SUPABASE_ANON_KEY"))
    supabase_predictions_table: str = field(
        default_factory=lambda: os.environ.get("SUPABASE_PREDICTIONS_TABLE", "channel_predictions")
    )
    supabase_channels_table: str = field(
        default_factory=lambda: os.environ.get("SUPABASE_CHANNELS_TABLE", "channels")
    )
    supabase_feedback_table: str = field(
        default_factory=lambda: os.environ.get("SUPABASE_FEEDBACK_TABLE", "prediction_feedback")
    )
    youtube_api_key: Optional[str] = field(default_factory=lambda: os.environ.get("YOUTUBE_API_KEY"))


@lru_cache
def get_settings() -> Settings:
    return Settings()

