from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


class PredictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    features: Optional[Dict[str, float]] = Field(
        default=None,
        description="Feature vector keyed by feature name. When omitted, the server attempts to hydrate from Supabase.",
    )
    channel_handle: Optional[str] = Field(
        default=None,
        description="Optional channel handle provided by the client for logging.",
    )
    channel_id: Optional[str] = Field(
        default=None,
        description="Resolved channel ID, if available.",
    )
    context: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Additional metadata supplied by the extension.",
    )

    @field_validator("features")
    def _ensure_numeric(cls, value: Dict[str, Any] | None) -> Optional[Dict[str, float]]:
        if value is None:
            return None
        casted: Dict[str, float] = {}
        for key, raw in value.items():
            try:
                casted[key] = float(raw)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"Feature '{key}' must be numeric.") from exc
        return casted


class PredictionResponse(BaseModel):
    model_config = ConfigDict(protected_namespaces=())
    pred: int = Field(..., description="Binary classification output (1 indicates flagged).")
    proba: float = Field(..., description="Probability of the positive class.")
    feature_order: List[str] = Field(..., description="Ordered feature names used for this prediction.")
    features: Dict[str, float] = Field(..., description="Normalized feature payload used for inference.")
    model_path: str = Field(..., description="Filesystem path to the loaded model artifact.")
    model_meta_path: str = Field(..., description="Filesystem path to the metadata file.")
    model_version: str = Field(..., description="Semantic version of the API service.")
    profile: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Channel metadata retrieved from Supabase, if available.",
    )


class ChannelAnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    handle: str = Field(..., min_length=1, description="YouTube channel handle (with or without @) or channel ID.")
    tz_out: str = Field(
        default="America/New_York",
        description="Timezone used when computing recent upload metrics.",
    )
    window_days: int = Field(
        default=180,
        ge=7,
        le=365,
        description="Rolling window size (days) used for EMPD calculations.",
    )
    context: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Optional metadata stored alongside Supabase logs.",
    )


class ChannelAnalyzeResponse(BaseModel):
    model_config = ConfigDict(protected_namespaces=())
    traits: Dict[str, Any] = Field(..., description="Aggregated channel statistics and metadata.")
    features: Dict[str, float] = Field(..., description="Normalized features fed into the ML model.")
    prediction: PredictionResponse = Field(..., description="Model output for the provided channel.")
    supabase_status: str = Field(
        ...,
        description="Outcome of the Supabase profile upsert (stored/skipped/error).",
    )
    supabase_error: Optional[str] = Field(
        default=None,
        description="Error message when Supabase persistence fails.",
    )


class BlockedChannelItem(BaseModel):
    model_config = ConfigDict(protected_namespaces=())
    channel_id: Optional[str] = Field(..., description="YouTube channel ID (UC...)")
    handle: Optional[str] = Field(default=None, description="Channel handle (@...)")
    channel_metadata: Dict[str, Any] = Field(default_factory=dict, description="Channel metadata from YouTube")
    is_ai: bool = Field(..., description="Whether channel is flagged as AI/low-effort")
    confidence: float = Field(..., description="Confidence score (0.0-1.0)")
    model_version: Optional[str] = Field(default=None, description="Model version used")
    predicted_at: Optional[str] = Field(default=None, description="When prediction was made")
    context: Optional[Dict[str, Any]] = Field(default=None, description="Additional context")


class BlockedChannelsResponse(BaseModel):
    model_config = ConfigDict(protected_namespaces=())
    count: int = Field(..., description="Number of blocked channels returned")
    channels: List[BlockedChannelItem] = Field(..., description="List of blocked channels")



