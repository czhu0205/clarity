from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, Iterable

from model.yt_data import get_yt_data, compute_derived_features, apply_log_transforms


class ChannelAnalysisError(RuntimeError):
    """Raised when channel analysis fails or returns no data."""


@dataclass(frozen=True)
class ChannelAnalysisResult:
    traits: Dict[str, Any]
    features: Dict[str, float]


# Fields to include in traits (context for the UI)
TRAIT_FIELDS: tuple[str, ...] = (
    "channel_name",
    "id",
    "title",
    "country",
    "sub_count",
    "video_count",
    "view_count",
    "description_len",
    "channel_age_days",
    "top_category_id",
)


def _select_features(
    source: Dict[str, float],
    feature_names: Iterable[str],
) -> Dict[str, float]:
    """Select and validate features for model inference."""
    features: Dict[str, float] = {}
    for name in feature_names:
        value = source.get(name)
        if value is None:
            features[name] = float("nan")
            continue
        try:
            features[name] = float(value)
        except (TypeError, ValueError):
            features[name] = float("nan")
    return features


def analyze_channel(
    handle: str,
    *,
    api_key: str,
    feature_names: Iterable[str],
    tz_out: str = "America/New_York",
    window_days: int = 180,
) -> ChannelAnalysisResult:
    """
    Fetch YouTube channel data and extract features for model inference.
    
    Uses only 3 API calls via get_yt_data:
    1. channels.list - Channel metadata
    2. playlistItems.list - Recent video IDs
    3. videos.list - Video statistics
    
    Args:
        handle: YouTube channel handle (e.g., "@MrBeast")
        api_key: YouTube Data API v3 key
        feature_names: Feature names expected by the model
        tz_out: Timezone for date processing (unused, kept for API compat)
        window_days: Analysis window (unused, kept for API compat)
    
    Returns:
        ChannelAnalysisResult with traits and feature vector
    
    Raises:
        ChannelAnalysisError: If API call fails or returns no data
    """
    if not api_key:
        raise ChannelAnalysisError("YouTube API key missing.")
    
    # Fetch base channel data (3 API calls)
    base_data = get_yt_data(handle, api_key)
    if base_data is None:
        raise ChannelAnalysisError(f"Failed to fetch data for channel: {handle}")
    
    # Extract traits for UI display
    traits = {field: base_data.get(field) for field in TRAIT_FIELDS}
    # Ensure id is present (required for Supabase)
    channel_id = traits.get("id") or base_data.get("id")
    if not channel_id:
        raise ChannelAnalysisError(f"Channel ID missing in API response for: {handle}. This usually means the YouTube API quota is exceeded or the channel doesn't exist.")
    # Ensure id is set in traits
    traits["id"] = channel_id
    
    # Compute all features (base + derived)
    all_features = compute_derived_features(base_data)
    
    # Apply log transforms (matching training preprocessing)
    transformed_features = apply_log_transforms(all_features)
    
    # Select only the features needed by the model
    features = _select_features(transformed_features, feature_names)
    
    return ChannelAnalysisResult(traits=traits, features=features)
