"""
Utility helpers shared by the playground notebook.

This module serves two purposes:

1. Re-export the YouTube metadata helpers that originally lived in `API.util`
   so older notebook cells that rely on `import util` keep working.
2. Provide lightweight data-science helpers (e.g., feature inference) that are
   used outside of the API package.
"""

from __future__ import annotations

from typing import Iterable, List, Sequence

import pandas as pd

from .API.util import (  # Re-export for backwards compatibility
    channelId_get_channel_info_table,
    forHandle_get_channel_info_table,
    get_channel_shorts_videos_table,
    get_channel_videos_table,
    get_channels_longform_videos_table,
    get_youtube_channel_info,
    is_channel_flagged,
)

__all__ = [
    # API util exports
    "get_youtube_channel_info",
    "forHandle_get_channel_info_table",
    "channelId_get_channel_info_table",
    "get_channel_videos_table",
    "get_channels_longform_videos_table",
    "get_channel_shorts_videos_table",
    "is_channel_flagged",
    # Local helpers
    "_infer_numeric_features",
    "infer_numeric_features",
]

_DEFAULT_EXCLUDE = frozenset({"label", "source"})


def _clean_object_series(series: pd.Series) -> pd.Series:
    """
    Best-effort coercion for object/string columns that might contain numbers
    with punctuation (commas, percent signs, currency symbols, etc.).
    """
    str_values = (
        series.astype("string")
        .str.strip()
        .str.replace(",", "", regex=False)
        .str.replace("%", "", regex=False)
        .str.replace("$", "", regex=False)
        .str.replace("\u202f", "", regex=False)  # narrow no-break space
    )
    str_values = str_values.replace(
        {
            "": pd.NA,
            "nan": pd.NA,
            "None": pd.NA,
            "null": pd.NA,
            "NaN": pd.NA,
        }
    )
    return pd.to_numeric(str_values, errors="coerce")


def _to_numeric(series: pd.Series) -> pd.Series:
    """
    Return a numeric view of `series`, coercing non-numeric dtypes when needed.
    """
    if series.empty:
        return pd.Series(dtype="float64")
    if pd.api.types.is_numeric_dtype(series) or pd.api.types.is_bool_dtype(series):
        return pd.to_numeric(series, errors="coerce")
    if pd.api.types.is_datetime64_any_dtype(series):
        dt = pd.to_datetime(series, errors="coerce", utc=True)
        return pd.Series(dt.view("int64"), index=series.index, dtype="float64")
    return _clean_object_series(series)


def _is_numeric_like(series: pd.Series, *, min_fraction: float) -> bool:
    """
    Determine whether at least `min_fraction` of the values can be interpreted
    as numeric.
    """
    numeric = _to_numeric(series)
    if numeric.empty:
        return False
    fraction = float(numeric.notna().mean())
    return fraction >= min_fraction


def _has_variation(series_list: Iterable[pd.Series], *, min_unique: int) -> bool:
    """
    Ensure that the combined numeric values contain at least `min_unique`
    distinct observations. This prevents constant columns from being selected.
    """
    combined = pd.concat([_to_numeric(s) for s in series_list], ignore_index=True)
    combined = combined.dropna()
    if combined.empty:
        return False
    return int(combined.nunique(dropna=True)) >= min_unique


def _infer_numeric_features(
    df_a: pd.DataFrame,
    df_b: pd.DataFrame,
    *,
    min_numeric_fraction: float = 0.8,
    min_unique_values: int = 2,
    exclude: Sequence[str] | None = None,
) -> List[str]:
    """
    Infer a stable list of numeric feature columns shared between two DataFrames.

    Parameters
    ----------
    df_a, df_b
        The two labeled tables (e.g., human vs. slop) that share a schema
        overlap.
    min_numeric_fraction
        Minimum fraction of values in *each* dataset that must be coercible to
        numeric for the column to be considered.
    min_unique_values
        Require at least this many distinct numeric values across both datasets
        (after dropping NaNs) to avoid selecting constant columns.
    exclude
        Optional iterable of column names that should never be returned.

    Returns
    -------
    List[str]
        Ordered list of column names that meet the numeric criteria.
    """
    if not isinstance(df_a, pd.DataFrame) or not isinstance(df_b, pd.DataFrame):
        raise TypeError("Both inputs must be pandas DataFrames.")

    skip = {str(c).lower() for c in _DEFAULT_EXCLUDE}
    if exclude:
        skip.update(str(c).lower() for c in exclude)

    common_cols = [c for c in df_a.columns if c in df_b.columns]
    numeric_cols: List[str] = []
    for col in common_cols:
        col_key = str(col).lower()
        if col_key in skip:
            continue
        s_a = df_a[col]
        s_b = df_b[col]
        if not (
            _is_numeric_like(s_a, min_fraction=min_numeric_fraction)
            and _is_numeric_like(s_b, min_fraction=min_numeric_fraction)
        ):
            continue
        if not _has_variation((s_a, s_b), min_unique=min_unique_values):
            continue
        numeric_cols.append(col)
    return numeric_cols


def infer_numeric_features(
    df_a: pd.DataFrame,
    df_b: pd.DataFrame,
    **kwargs,
) -> List[str]:
    """
    Public wrapper for `_infer_numeric_features`.
    """
    return _infer_numeric_features(df_a, df_b, **kwargs)


