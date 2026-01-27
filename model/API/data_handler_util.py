

import csv
import io
import math
import re
import logging
from pathlib import Path
from typing import List, Tuple, Optional, Callable, Mapping, Sequence, Dict

import requests
import numpy as np
import pandas as pd

# Local imports
from .util import (
    get_channel_videos_table,
    get_channel_shorts_videos_table,
    get_channels_longform_videos_table,
)

def split_handles_by_genuine(csv_file_path: str) -> Tuple[List[str], List[str]]:
    """
    Reads a CSV file with columns 'channelHandle' and 'is_low_effort'
    and returns two lists: (slop_handles, non_slop_handles).

    Args:
        csv_file_path (str): Path to the CSV file.

    Returns:
        Tuple[List[str], List[str]]: A tuple containing:
            - slop_handles: list of handles where is_low_effort == 'TRUE'
            - non_slop_handles: list of handles where genuine == 'FALSE'
    """
    slop_handles = []
    non_slop_handles = []

    with open(csv_file_path, newline='', encoding='utf-8') as csvfile:
        reader = csv.DictReader(csvfile)
        for row in reader:
            handle = row.get("channelHandle")
            is_low_effort = row.get("genuine")

            if not handle:
                continue  # skip empty rows

            if is_low_effort and is_low_effort.strip().upper() == "TRUE":
                slop_handles.append(handle)
            else:
                non_slop_handles.append(handle)

    return slop_handles, non_slop_handles


# -----------------------------
# Notebook helper utilities
# -----------------------------

log = logging.getLogger("nb")
if not log.handlers:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")


# Default data/output roots (can be overridden via configure_paths)
DATA: Path = Path.cwd() / "API"
OUT: Path = DATA / "artifacts"
OUT.mkdir(parents=True, exist_ok=True)
_REPO_ROOT: Path = Path(__file__).resolve().parent.parent


def configure_paths(base: Path | str) -> None:
    """
    Configure module-level DATA/OUT directories for CSV I/O.
    """
    global DATA, OUT
    base_path = Path(base)
    DATA = base_path
    OUT = base_path / "artifacts"
    OUT.mkdir(parents=True, exist_ok=True)


def _resolve_csv_path(name: str | Path) -> Path:
    """
    Resolve `name` to an existing CSV path.

    Preference order:
    1. Explicit absolute paths
    2. Repo-root relative paths (full dataset copies)
    3. DATA directory configured via `configure_paths`
    4. Current working directory fallback
    """
    path = Path(name)
    if path.is_absolute():
        return path

    candidates = [
        _REPO_ROOT / path,
        DATA / path,
        Path.cwd() / path,
    ]

    for candidate in candidates:
        if candidate.exists():
            return candidate

    raise FileNotFoundError(
        f"Could not locate CSV '{name}'. Checked: "
        + ", ".join(str(c) for c in candidates)
    )


def load_csv(name: str) -> pd.DataFrame:
    path = _resolve_csv_path(name)
    df = pd.read_csv(path)

    # Drop auto-generated index columns
    unnamed_cols = [col for col in df.columns if col.startswith("Unnamed")]
    if unnamed_cols:
        df = df.drop(columns=unnamed_cols)

    # Normalize whitespace-only strings to NA and drop fully-empty rows
    df = df.replace(r"^\s*$", pd.NA, regex=True)
    before = len(df)
    df = df.dropna(how="all")
    removed = before - len(df)
    if removed:
        log.info("Dropped %d empty rows from %s", removed, path.name)

    assert not df.empty, f"{name} is empty after cleaning"
    assert df.columns.is_unique, f"Duplicate columns in {name}"
    return df.reset_index(drop=True)


def save_csv(df: pd.DataFrame, name: str, *, versioned: bool = True) -> Path:
    from datetime import datetime
    if versioned:
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        path = OUT / f"{name.rstrip('.csv')}_{stamp}.csv"
    else:
        path = OUT / name
    df.to_csv(path, index=False)
    try:
        log.info("Saved %s (%d rows, %d cols)", path.name, len(df), df.shape[1])
    except Exception:
        pass
    return path


def maybe_sample(df: pd.DataFrame, n: Optional[int] = None, *, fast: bool = False) -> pd.DataFrame:
    if fast and n is not None and len(df) > n:
        return df.head(n)
    return df


# -----------------------------
# Time-series + stats helpers
# -----------------------------

def get_channel_id_for_handle(handle: str, api_key: str, timeout: int = 15) -> Optional[str]:
    """
    Look up a YouTube channel ID by handle using the YouTube Data API v3.
    """
    clean = handle.lstrip("@").strip()
    params = {
        "part": "id",
        "forHandle": clean,
        "key": api_key,
        "fields": "items(id)",
    }
    resp = requests.get("https://www.googleapis.com/youtube/v3/channels", params=params, timeout=timeout)
    resp.raise_for_status()
    data = resp.json()
    items = data.get("items", [])
    return items[0]["id"] if items else None


def parse_rfc3339_utc(series: pd.Series) -> pd.DatetimeIndex:
    return pd.to_datetime(series, utc=True, errors="raise")


def iso8601_duration_to_timedelta(s) -> pd.Timedelta:
    from datetime import timedelta
    if s is None or (isinstance(s, float) and math.isnan(s)):
        return pd.Timedelta(seconds=0)
    if isinstance(s, (timedelta, pd.Timedelta, np.timedelta64)):
        td = pd.to_timedelta(s, errors="coerce")
        return td if pd.notna(td) else pd.Timedelta(seconds=0)
    if isinstance(s, str) and s:
        m = re.match(r"^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$", s)
        if m:
            d, h, m_, s_ = m.groups()
            return pd.Timedelta(days=int(d or 0), hours=int(h or 0), minutes=int(m_ or 0), seconds=int(s_ or 0))
    td = pd.to_timedelta(s, errors="coerce")
    return td if pd.notna(td) else pd.Timedelta(seconds=0)


def yt_to_timeseries(df: pd.DataFrame, ts_col: str = "Video Upload Date", tz_out: str = "America/New_York") -> pd.DataFrame:
    if ts_col not in df.columns:
        raise KeyError(f"Missing column: {ts_col}")
    ts_utc = parse_rfc3339_utc(df[ts_col]).sort_values()
    ts_local = ts_utc.dt.tz_convert(tz_out)
    out = pd.DataFrame({"upload_ts_utc": ts_utc.values, "upload_ts_local": ts_local.values})
    out = out.sort_values("upload_ts_utc").reset_index(drop=True)
    out["date_local"] = out["upload_ts_local"].dt.date
    out["elapsed_since_prev_sec"] = out["upload_ts_utc"].diff().dt.total_seconds()
    return out


def counts_per_day(ts_df: pd.DataFrame) -> pd.DataFrame:
    g = ts_df.groupby("date_local").size().rename("count").to_frame()
    full_idx = pd.date_range(start=g.index.min(), end=g.index.max(), freq="D").date
    g = g.reindex(full_idx, fill_value=0)
    g.index.name = "date_local"
    return g.reset_index()


def fit_poisson_lambda(counts) -> float:
    a = np.asarray(counts, dtype=float)
    return float(a.mean()) if a.size else 0.0


def overdispersion_ratio(counts) -> float:
    a = np.asarray(counts, dtype=float)
    m = float(a.mean()) if a.size else 0.0
    if m <= 0:
        return float("inf")
    v = float(a.var(ddof=1)) if a.size > 1 else 0.0
    return v / m


def poisson_tail_pvalue(k: int, mu: float) -> float:
    if k <= 0:
        return 1.0
    if mu <= 0:
        return 0.0
    if mu <= 50:
        pmf = math.exp(-mu)
        cdf = pmf
        for x in range(1, int(k)):
            pmf *= mu / x
            cdf += pmf
            if 1.0 - cdf < 1e-15:
                break
        return max(0.0, min(1.0, 1.0 - cdf))
    z = (k - 0.5 - mu) / math.sqrt(mu)
    Phi = 0.5 * (1 + math.erf(z / math.sqrt(2)))
    return max(0.0, min(1.0, 1.0 - Phi))


def window_tail_test(count_in_window: int, exposure_days: float, lambda_per_day: float) -> float:
    return poisson_tail_pvalue(int(count_in_window), float(lambda_per_day) * float(exposure_days))


def daily_counts_from_csv(csv_bytes: bytes, tz_out: str = "America/New_York") -> pd.DataFrame:
    df = pd.read_csv(io.BytesIO(csv_bytes))
    ts = yt_to_timeseries(df, ts_col="Video Upload Date", tz_out=tz_out)
    return counts_per_day(ts)


def analyze_channel_tuple(csv_bytes: bytes, tz_out: str = "America/New_York") -> Tuple[float, float, float]:
    daily = daily_counts_from_csv(csv_bytes, tz_out=tz_out)
    lam_day = fit_poisson_lambda(daily["count"])
    phi = overdispersion_ratio(daily["count"])
    k7 = int(daily.tail(7)["count"].sum())
    p7 = window_tail_test(k7, exposure_days=7, lambda_per_day=lam_day)
    return lam_day, phi, p7


def compare_against_baseline(
    baseline_csv_bytes: bytes,
    candidate_csv_bytes: bytes,
    *,
    windows: Tuple[int, ...] = (7, 14, 30),
    alpha: float = 1e-6,
    tz_out: str = "America/New_York",
) -> Dict:
    base_daily = daily_counts_from_csv(baseline_csv_bytes, tz_out=tz_out)
    cand_daily = daily_counts_from_csv(candidate_csv_bytes, tz_out=tz_out)

    lam_base = fit_poisson_lambda(base_daily["count"])
    phi_base = overdispersion_ratio(base_daily["count"])
    lam_cand = fit_poisson_lambda(cand_daily["count"])
    phi_cand = overdispersion_ratio(cand_daily["count"])

    pvals: Dict[int, float] = {}
    hits = 0
    for W in windows:
        if len(cand_daily) < W:
            pvals[W] = 1.0
            continue
        k = int(cand_daily["count"].tail(W).sum())
        mu = lam_base * W
        p = poisson_tail_pvalue(k, mu)
        pvals[W] = p
        if p < alpha:
            hits += 1

    flag = (hits >= 2) or any(p < alpha / 10 for p in pvals.values())

    return {
        "baseline_lambda_day": lam_base,
        "baseline_phi": phi_base,
        "candidate_lambda_day": lam_cand,
        "candidate_phi": phi_cand,
        "pvals": pvals,
        "sustained_hits": hits,
        "flag": flag,
        "alpha": alpha,
    }


def empd_from_table(
    df: pd.DataFrame,
    *,
    window_days: int = 180,
    tz_out: str = "America/New_York",
    min_ignore: float = 0.0,
    cap_minutes: float | None = 120.0,
) -> Dict[str, float]:
    ts = pd.to_datetime(df["Video Upload Date"], utc=True).dt.tz_convert(tz_out)
    dur_min = pd.to_numeric(df["Video Duration"], errors="coerce") / 60.0
    cutoff = ts.max() - pd.Timedelta(days=window_days)
    mask = ts >= cutoff
    recent = dur_min[mask].dropna()
    if recent.empty or window_days <= 0:
        return {
            "uploads_in_window": int(mask.sum()),
            "minutes_sum_in_window": 0.0,
            "empd_raw": 0.0,
            "empd_cap120": 0.0,
        }
    empd_raw = recent.sum() / window_days
    eff = recent.values - float(min_ignore)
    eff = np.maximum(eff, 0.0)
    if cap_minutes is not None and not np.isinf(cap_minutes):
        eff = np.minimum(eff, float(cap_minutes))
    empd_adj = eff.sum() / window_days
    return {
        "uploads_in_window": int(mask.sum()),
        "minutes_sum_in_window": float(recent.sum()),
        "empd_raw": float(empd_raw),
        "empd_cap120": float(empd_adj),
    }


def analysis_shortform(handle: str, api_key: str) -> List[float]:
    channel_id = get_channel_id_for_handle(handle, api_key)
    df = get_channel_shorts_videos_table(channel_id, api_key, max_results=200)
    df["Video Upload Date"] = pd.to_datetime(df["Video Upload Date"], utc=True)
    df = df.sort_values("Video Upload Date").reset_index(drop=True)
    df["Index"] = np.arange(1, len(df) + 1)
    elapsed_sec = df["Video Upload Date"].diff().dt.total_seconds().fillna(0)
    df["Elapsed time from most recent upload"] = elapsed_sec / 86400.0
    df["Elapsed (HH:MM:SS)"] = pd.to_timedelta(elapsed_sec, unit="s").astype(str)
    df["Elapsed (hours)"] = elapsed_sec / 3600.0
    df = df.drop(columns="Index")
    ts_df = yt_to_timeseries(df, ts_col="Video Upload Date", tz_out="America/New_York")
    daily = counts_per_day(ts_df)
    lam_day = fit_poisson_lambda(daily["count"])
    phi = overdispersion_ratio(daily["count"])
    k7 = int(daily.tail(7)["count"].sum())
    p7 = window_tail_test(k7, exposure_days=7, lambda_per_day=lam_day)
    return [float(lam_day), float(phi), float(p7)]


def analysis_longform(handle: str, api_key: str) -> List[float]:
    channel_id = get_channel_id_for_handle(handle, api_key)
    df = get_channels_longform_videos_table(channel_id, api_key, max_results=200)
    df["Video Upload Date"] = pd.to_datetime(df["Video Upload Date"], utc=True)
    df = df.sort_values("Video Upload Date").reset_index(drop=True)
    df["Index"] = np.arange(1, len(df) + 1)
    elapsed_sec = df["Video Upload Date"].diff().dt.total_seconds().fillna(0)
    df["Elapsed time from most recent upload"] = elapsed_sec / 86400.0
    df["Elapsed (HH:MM:SS)"] = pd.to_timedelta(elapsed_sec, unit="s").astype(str)
    df["Elapsed (hours)"] = elapsed_sec / 3600.0
    df = df.drop(columns="Index")
    ts_df = yt_to_timeseries(df, ts_col="Video Upload Date", tz_out="America/New_York")
    daily = counts_per_day(ts_df)
    lam_day = fit_poisson_lambda(daily["count"])
    phi = overdispersion_ratio(daily["count"])
    k7 = int(daily.tail(7)["count"].sum())
    p7 = window_tail_test(k7, exposure_days=7, lambda_per_day=lam_day)
    return [float(lam_day), float(phi), float(p7)]


def _extract_lam_phi(result) -> Tuple[float, float]:
    if isinstance(result, Mapping):
        lam = None
        phi = None
        for k_lam in ("lam_day", "lambda_day", "lambda", "λ/day"):
            if k_lam in result:
                lam = float(result[k_lam])
                break
        for k_phi in ("phi", "dispersion", "var_over_mean"):
            if k_phi in result:
                phi = float(result[k_phi])
                break
        if lam is not None and phi is not None:
            return lam, phi
    if isinstance(result, str) and result.strip().startswith("["):
        try:
            parsed = eval(result, {"__builtins__": {}}, {})
            if isinstance(parsed, Sequence) and len(parsed) >= 2:
                return float(parsed[0]), float(parsed[1])
        except Exception:
            pass
    tolist = getattr(result, "tolist", None)
    if callable(tolist):
        try:
            seq = tolist()
            if isinstance(seq, Sequence) and len(seq) >= 2:
                return float(seq[0]), float(seq[1])
        except Exception:
            pass
    try:
        seq = list(result)
        if len(seq) >= 2:
            return float(seq[0]), float(seq[1])
    except Exception:
        pass
    raise ValueError("Could not extract lam_day and phi from analysis() result")


def batch_analysis_longandshort(
    channel_list: List[str],
    api_key: str,
    *,
    tz_out: str = "America/New_York",
    window_days: int = 180,
) -> pd.DataFrame:
    rows: List[Dict] = []
    for ch in channel_list:
        cid = ch
        if isinstance(ch, str) and not ch.startswith("UC"):
            try:
                cid = get_channel_id_for_handle(ch, api_key) or ch
            except Exception:
                pass
        try:
            raw = get_channel_videos_table(cid, api_key, max_results=200)
            ts_df = yt_to_timeseries(raw, ts_col="Video Upload Date", tz_out=tz_out)
            daily = counts_per_day(ts_df)
            lam = fit_poisson_lambda(daily["count"])
            phi = overdispersion_ratio(daily["count"])
            m = empd_from_table(
                raw,
                window_days=window_days,
                tz_out=tz_out,
                min_ignore=0,
                cap_minutes=120.0,
            )
            rows.append({
                "channel_name": ch,
                "channel_id": cid,
                "lam_day": lam,
                "phi": phi,
                "empd_raw": m["empd_raw"],
                "empd_cap120": m["empd_cap120"],
                "uploads_in_window": m["uploads_in_window"],
                "minutes_sum_in_window": m["minutes_sum_in_window"],
            })
        except Exception:
            rows.append({
                "channel_name": np.nan,
                "channel_id": cid,
                "lam_day": np.nan,
                "phi": np.nan,
                "empd_raw": np.nan,
                "empd_cap120": np.nan,
                "uploads_in_window": np.nan,
                "minutes_sum_in_window": np.nan,
            })
    df = pd.DataFrame.from_records(
        rows,
        columns=[
            "channel_name",
            "channel_id",
            "lam_day",
            "phi",
            "empd_raw",
            "empd_cap120",
            "uploads_in_window",
            "minutes_sum_in_window",
        ],
    ).astype({
        "channel_id": "string",
        "lam_day": "float",
        "phi": "float",
        "empd_raw": "float",
        "empd_cap120": "float",
        "uploads_in_window": "float",
        "minutes_sum_in_window": "float",
    })
    return df.round({
        "lam_day": 6,
        "phi": 6,
        "empd_raw": 2,
        "empd_cap120": 2,
        "minutes_sum_in_window": 1,
    })


def batch_analysis_segregated(
    channel_list: List[str],
    api_key: str,
    *,
    tz_out: str = "America/New_York",
    window_days: int = 180,
) -> pd.DataFrame:
    rows: List[Dict] = []
    for ch in channel_list:
        cid = ch
        if isinstance(ch, str) and not ch.startswith("UC"):
            try:
                resolved = get_channel_id_for_handle(ch, api_key)
                if resolved:
                    cid = resolved
            except Exception:
                pass
        lam_s = phi_s = empd_raw_s = uploads_s = float("nan")
        try:
            df_s = get_channel_shorts_videos_table(cid, api_key, max_results=200)
            df_s = df_s.copy()
            df_s["Video Upload Date"] = pd.to_datetime(df_s["Video Upload Date"], utc=True)
            df_s = df_s.sort_values("Video Upload Date").reset_index(drop=True)
            ts_s = yt_to_timeseries(df_s, ts_col="Video Upload Date", tz_out=tz_out)
            daily_s = counts_per_day(ts_s)
            lam_s = fit_poisson_lambda(daily_s["count"])
            phi_s = overdispersion_ratio(daily_s["count"])
            m_s = empd_from_table(df_s, window_days=window_days, tz_out=tz_out, min_ignore=0, cap_minutes=120)
            empd_raw_s = float(m_s.get("empd_raw", float("nan")))
            uploads_s = float(m_s.get("uploads_in_window", float("nan")))
        except Exception:
            pass
        lam_l = phi_l = empd_raw_l = empd_adj_l = uploads_l = float("nan")
        try:
            df_l = get_channels_longform_videos_table(cid, api_key, max_results=200)
            df_l = df_l.copy()
            df_l["Video Upload Date"] = pd.to_datetime(df_l["Video Upload Date"], utc=True)
            df_l = df_l.sort_values("Video Upload Date").reset_index(drop=True)
            ts_l = yt_to_timeseries(df_l, ts_col="Video Upload Date", tz_out=tz_out)
            daily_l = counts_per_day(ts_l)
            lam_l = fit_poisson_lambda(daily_l["count"])
            phi_l = overdispersion_ratio(daily_l["count"])
            m_l = empd_from_table(df_l, window_days=window_days, tz_out=tz_out, min_ignore=0, cap_minutes=120.0)
            empd_raw_l = float(m_l.get("empd_raw", float("nan")))
            empd_adj_l = float(m_l.get("empd_cap120", float("nan")))
            uploads_l = float(m_l.get("uploads_in_window", float("nan")))
        except Exception:
            pass
        rows.append({
            "channel_name": ch,
            "lam_day_short": lam_s,
            "phi_short": phi_s,
            "empd_raw_short": empd_raw_s,
            "uploads_in_window_short": uploads_s,
            "lam_day_long": lam_l,
            "phi_long": phi_l,
            "empd_raw_long": empd_raw_l,
            "empd_cap120_long": empd_adj_l,
            "uploads_in_window_long": uploads_l,
        })
    cols = [
        "channel_name",
        "lam_day_short",
        "phi_short",
        "empd_raw_short",
        "uploads_in_window_short",
        "lam_day_long",
        "phi_long",
        "empd_raw_long",
        "empd_cap120_long",
        "uploads_in_window_long",
    ]
    df = pd.DataFrame.from_records(rows, columns=cols).astype({
        "lam_day_short": "float",
        "phi_short": "float",
        "empd_raw_short": "float",
        "uploads_in_window_short": "float",
        "lam_day_long": "float",
        "phi_long": "float",
        "empd_raw_long": "float",
        "empd_cap120_long": "float",
        "uploads_in_window_long": "float",
    })
    return df.round({
        "lam_day_short": 6,
        "phi_short": 6,
        "empd_raw_short": 2,
        "lam_day_long": 6,
        "phi_long": 6,
        "empd_raw_long": 2,
        "empd_cap120_long": 2,
    })


def get_channel_df(channel_id: str, api_key: str) -> pd.DataFrame:
    # Accept either a channel ID (e.g., "UC...") or a handle (e.g., "@name" or "name").
    cid = channel_id
    if isinstance(cid, str) and not cid.startswith("UC"):
        resolved = get_channel_id_for_handle(cid, api_key)
        if resolved:
            cid = resolved
        else:
            raise ValueError(f"Could not resolve channel handle: {channel_id}")
    df = get_channel_shorts_videos_table(cid, api_key, max_results=200)
    df["Video Upload Date"] = pd.to_datetime(df["Video Upload Date"], utc=True)
    df = df.sort_values("Video Upload Date").reset_index(drop=True)
    df["Index"] = np.arange(1, len(df) + 1)
    elapsed_sec = df["Video Upload Date"].diff().dt.total_seconds().fillna(0)
    df["Elapsed time from most recent upload"] = elapsed_sec / 86400.0
    df["Elapsed (HH:MM:SS)"] = pd.to_timedelta(elapsed_sec, unit="s").astype(str)
    df["Elapsed (hours)"] = elapsed_sec / 3600.0
    df = df.drop(columns="Index")
    return df


# -----------------------------
# Unsupervised helpers
# -----------------------------

def _safe_kmeans_labels(X_array: np.ndarray) -> tuple[np.ndarray, str]:
    """
    Compute 2-cluster labels robustly with graceful fallbacks:
    1) KMeans, then 2) MiniBatchKMeans, then 3) AgglomerativeClustering.

    Returns (labels, method_name).
    """
    try:
        from sklearn.cluster import KMeans  # type: ignore
        km = KMeans(n_clusters=2, n_init=20, random_state=42)
        return km.fit_predict(X_array), "kmeans"
    except Exception:
        try:
            from sklearn.cluster import MiniBatchKMeans  # type: ignore
            mb = MiniBatchKMeans(n_clusters=2, n_init=20, random_state=42, batch_size=64)
            return mb.fit_predict(X_array), "minibatch_kmeans"
        except Exception:
            from sklearn.cluster import AgglomerativeClustering  # type: ignore
            ag = AgglomerativeClustering(n_clusters=2)
            return ag.fit_predict(X_array), "agglomerative"


def _norm_handle(s: str) -> str:
    s = str(s)
    return s[1:].lower() if s.startswith("@") else s.lower()


def augment_with_channel_info(
    output: pd.DataFrame,
    api_key: str,
    fetch_fn: Optional[Callable[[str, str], pd.DataFrame]] = None,
    *,
    channel_col: str = "channel_name",
    suffix_info: str = "_info",
) -> pd.DataFrame:
    if fetch_fn is None:
        fetch_fn = None
        try:
            from .util import forHandle_get_channel_info_table  # type: ignore
            fetch_fn = forHandle_get_channel_info_table
        except Exception:
            pass
        if fetch_fn is None:
            raise RuntimeError("forHandle_get_channel_info_table not available in util")
    handles = (
        output[channel_col].dropna().map(_norm_handle).drop_duplicates().tolist()
    )
    rows = []
    for h in handles:
        try:
            df = fetch_fn(f"@{h}", api_key)  # type: ignore[misc]
        except Exception:
            df = None
        if df is None or df.empty:
            rows.append(pd.DataFrame({"channel_name_norm": [h]}))
        else:
            m = df.copy()
            m["channel_name_norm"] = h
            rows.append(m)
    info_df = pd.concat(rows, ignore_index=True) if rows else pd.DataFrame({"channel_name_norm": []})
    output_aug = (
        output.assign(channel_name_norm=output[channel_col].map(_norm_handle))
        .merge(info_df, on="channel_name_norm", how="left", suffixes=("", suffix_info))
        .drop(columns=["channel_name_norm"])
    )
    return output_aug


# -------- Plotting helpers --------
try:
    import matplotlib.pyplot as plt  # noqa: E402
except ImportError:
    plt = None  # Plotting functions will fail gracefully if matplotlib unavailable


def canonicalize_long(df: pd.DataFrame, window_days: int = 180) -> pd.DataFrame:
    out = df.rename(
        columns={
            "lam_day_long": "lam_day",
            "phi_long": "phi",
            "empd_raw_long": "empd_raw",
            "empd_cap120_long": "empd_cap120",
            "uploads_in_window_long": "uploads_in_window",
        }
    ).copy()
    out["minutes_sum_in_window"] = out["empd_raw"] * float(window_days)
    out["uploads_per_day"] = out["uploads_in_window"] / float(window_days)
    out["avg_min_per_upload"] = np.where(
        out["uploads_in_window"] > 0,
        out["minutes_sum_in_window"] / out["uploads_in_window"],
        np.nan,
    )
    out["cap_ratio"] = out["empd_cap120"] / out["empd_raw"]
    out.loc[~(out["lam_day"] > 0), "lam_day"] = np.nan
    return out


def canonicalize_short(df: pd.DataFrame, window_days: int = 180) -> pd.DataFrame:
    out = df.copy()
    if "empd_cap120_short" not in out.columns and "empd_raw_short" in out.columns:
        out["empd_cap120_short"] = out["empd_raw_short"]
    out = out.rename(
        columns={
            "lam_day_short": "lam_day",
            "phi_short": "phi",
            "empd_raw_short": "empd_raw",
            "empd_cap120_short": "empd_cap120",
            "uploads_in_window_short": "uploads_in_window",
        }
    )
    if "minutes_sum_in_window" not in out.columns:
        out["minutes_sum_in_window"] = out.get("empd_raw", np.nan) * float(window_days)
    out["uploads_per_day"] = out.get("uploads_in_window", np.nan) / float(window_days)
    out["avg_min_per_upload"] = np.where(
        out.get("uploads_in_window", np.nan) > 0,
        out.get("minutes_sum_in_window", np.nan) / out.get("uploads_in_window", np.nan),
        np.nan,
    )
    if "empd_cap120" not in out.columns:
        out["empd_cap120"] = out.get("empd_raw", np.nan)
    out["cap_ratio"] = out["empd_cap120"] / out["empd_raw"]
    out.loc[~(out["lam_day"] > 0), "lam_day"] = np.nan
    return out


def plot_dashboard(
    creators_df: pd.DataFrame,
    farms_df: pd.DataFrame,
    *,
    window_days: int = 180,
    use: str = "long",
) -> None:
    if use not in ("long", "short"):
        raise ValueError("use must be 'long' or 'short'")
    if use == "long":
        cre = canonicalize_long(creators_df, window_days)
        frm = canonicalize_long(farms_df, window_days)
    else:
        cre = canonicalize_short(creators_df, window_days)
        frm = canonicalize_short(farms_df, window_days)
    def _scatter(ax, x, y, size, label):
        ax.scatter(
            x,
            y,
            s=np.clip(pd.Series(size).fillna(20), 20, 300),
            alpha=0.6,
            linewidths=0.5,
            edgecolors="k",
            label=label,
        )
    q_lam = frm["lam_day"].quantile(0.75)
    q_empd = frm["empd_cap120"].fillna(frm["empd_raw"]).quantile(0.75)
    fig, ax = plt.subplots(figsize=(7, 5))
    _scatter(ax, cre["lam_day"], cre["empd_cap120"], cre["uploads_in_window"], "creators")
    _scatter(ax, frm["lam_day"], frm["empd_cap120"], frm["uploads_in_window"], "farms")
    if pd.notna(q_lam):
        ax.axvline(q_lam, linestyle="--", alpha=0.6)
    if pd.notna(q_empd):
        ax.axhline(q_empd, linestyle="--", alpha=0.6)
    ax.set_xscale("log")
    ax.set_xlabel("λ/day (posting rate)")
    ax.set_ylabel("EMPD adj (min/day)")
    ax.set_title(f"Output vs Frequency — {use.upper()} (bubble = uploads in window)")
    ax.legend()
    plt.show()
    fig, ax = plt.subplots(figsize=(7, 4))
    ax.hist(cre["phi"].dropna(), bins=25, alpha=0.6, label="creators")
    ax.hist(frm["phi"].dropna(), bins=25, alpha=0.6, label="farms")
    ax.set_xlabel("φ = Var/Mean of daily uploads")
    ax.set_title(f"Burstiness (φ) — creators vs farms — {use.upper()}")
    ax.legend()
    plt.show()
    fig, ax = plt.subplots(figsize=(7, 4))
    ax.hist(cre["cap_ratio"].dropna(), bins=25, alpha=0.6, label="creators")
    ax.hist(frm["cap_ratio"].dropna(), bins=25, alpha=0.6, label="farms")
    ax.set_xlabel("cap_ratio = empd_cap120 / empd_raw")
    ax.set_title(f"Cap Ratio — creators vs farms — {use.upper()}")
    ax.legend()
    plt.show()
    fig, ax = plt.subplots(figsize=(7, 5))
    _scatter(ax, cre["avg_min_per_upload"], cre["cap_ratio"], cre["uploads_in_window"], "creators")
    _scatter(ax, frm["avg_min_per_upload"], frm["cap_ratio"], frm["uploads_in_window"], "farms")
    ax.set_xlabel("Avg minutes per upload (window)")
    ax.set_ylabel("cap_ratio")
    ax.set_title(f"Length profile vs Cap Ratio — {use.upper()}")
    ax.legend()
    plt.show()
    cre["uploads_per_day"] = cre["uploads_in_window"] / float(window_days)
    frm["uploads_per_day"] = frm["uploads_in_window"] / float(window_days)
    cre["accel"] = cre["uploads_per_day"] / cre["lam_day"]
    frm["accel"] = frm["uploads_per_day"] / frm["lam_day"]
    fig, ax = plt.subplots(figsize=(7, 5))
    _scatter(ax, cre["lam_day"], cre["accel"], cre["uploads_in_window"], "creators")
    _scatter(ax, frm["lam_day"], frm["accel"], frm["uploads_in_window"], "farms")
    ax.set_xscale("log")
    ax.axhline(1.0, linestyle="--", alpha=0.6)
    ax.set_ylabel("Acceleration = recent uploads/day ÷ λ/day")
    ax.set_xlabel("λ/day (posting rate)")
    ax.set_title(f"Recent Acceleration vs Long-run Cadence — {use.upper()}")
    ax.legend()
    plt.show()
    fig, axes = plt.subplots(2, 2, figsize=(10, 8))
    _scatter(axes[0, 0], cre["lam_day"], cre["empd_raw"], cre["uploads_in_window"], "creators")
    _scatter(axes[0, 0], frm["lam_day"], frm["empd_raw"], frm["uploads_in_window"], "farms")
    axes[0, 0].set_xscale("log")
    axes[0, 0].set_xlabel("λ/day")
    axes[0, 0].set_ylabel("EMPD raw")
    axes[0, 0].set_title(f"Raw minutes/day vs λ/day — {use.upper()}")
    axes[0, 0].legend()
    axes[0, 1].hist(cre["uploads_per_day"].dropna(), bins=25, alpha=0.6, label="creators")
    axes[0, 1].hist(frm["uploads_per_day"].dropna(), bins=25, alpha=0.6, label="farms")
    axes[0, 1].set_title(f"Uploads/day in window — {use.upper()}")
    axes[0, 1].legend()
    _scatter(axes[1, 0], cre["phi"], cre["empd_cap120"], cre["uploads_in_window"], "creators")
    _scatter(axes[1, 0], frm["phi"], frm["empd_cap120"], frm["uploads_in_window"], "farms")
    axes[1, 0].set_xlabel("φ")
    axes[1, 0].set_ylabel("EMPD adj")
    axes[1, 0].set_title(f"Burstiness vs Adjusted Output — {use.upper()}")
    axes[1, 1].hist(cre["avg_min_per_upload"].dropna(), bins=25, alpha=0.6, label="creators")
    axes[1, 1].hist(frm["avg_min_per_upload"].dropna(), bins=25, alpha=0.6, label="farms")
    axes[1, 1].set_title(f"Avg minutes per upload — {use.upper()}")
    axes[1, 1].legend()
    plt.tight_layout()
    plt.show()
