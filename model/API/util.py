import requests
import pandas as pd
from typing import List

def get_youtube_channel_info(channel_id: str, api_key: str) -> dict:
    """
    Look up a YouTube channel using the YouTube Data API v3.

#     Args:
#         channel_id (str): The ID of the YouTube channel.
#         api_key (str): Your YouTube Data API v3 key.

    Returns:
        dict: The channel information from YouTube's API.
    """
    url = "https://www.googleapis.com/youtube/v3/channels"
    params = {
        "part": "snippet,contentDetails,statistics",
        "forHandle": channel_id,
        "key": api_key
    }
    
#     response = requests.get(url, params=params)
    
#     if response.status_code == 200:
#         data = response.json()
#         if "items" in data and len(data["items"]) > 0:
#             return data["items"][0]  # return the first channel object
#         else:
#             return {"error": "Channel not found"}
#     else:
#         return {"error": f"Request failed with status code {response.status_code}"}
    
    
    
def forHandle_get_channel_info_table(forHandle: str, api_key: str) -> pd.DataFrame:
    url = "https://www.googleapis.com/youtube/v3/channels"
    params = {
        "part": "id,snippet,statistics,topicDetails,status,brandingSettings",
        "forHandle": forHandle,
        "key": api_key
    }        
    
    response = requests.get(url, params=params)
    
    if response.status_code != 200:
        raise RuntimeError(f"videos.list error: {response.status_code}")
            
    it = response.json().get("items", []) [0]
    vid = it.get("id")
    sn = it.get("snippet", {})
    st = it.get("statistics", {})
    td = it.get("topicDetails", {})
    status = it.get("status", {})
    bs = it.get("brandingSettings", {})
    
    channel_meta = {
        "id": vid,
        "title": sn.get("title"),
        "description": sn.get("description"),
        "publishedAt": sn.get("publishedAt"),
        "country": sn.get("country"),
        "viewCount": st.get("viewCount"),
        "subscriberCount": st.get("subscriberCount"),
        "hiddenSubscriberCount": st.get("hiddenSubscriberCount"),
        "videoCount": st.get("videoCount"),
        "topicIds": td.get("topicIds"),
        "topicCategories": td.get("topicCategories"),
        "privacyStatus": td.get("privacyStatus"),
        "isLinked": td.get("isLinked"),
        "longUploadsStatus": td.get("longUploadsStatus"),
        "madeForKids": td.get("madeForKids"),
        "branding_title": bs.get("channel").get("title"),
        "branding_description": bs.get("channel").get("description"),
        "branding_keywords": bs.get("channel").get("keywords"),
        "trackingAnalyticsAccountId": bs.get("channel").get("trackingAnalyticsAccountId"),
        "unsubscribedTrailer": bs.get("channel").get("unsubscribedTrailer"),
        "country": bs.get("channel").get("country")
    }

    

    # Convert dictionary into DataFrame
    df = pd.DataFrame([channel_meta])
    return df
    
    
    
    

    
def channelId_get_channel_info_table(channelId: str, api_key: str) -> pd.DataFrame:
    url = "https://www.googleapis.com/youtube/v3/channels"
    params = {
        "part": "id,snippet,statistics,topicDetails,status,brandingSettings",
        "id": channelId,
        "key": api_key
    }        
    
    response = requests.get(url, params=params)
    
    if response.status_code != 200:
        raise RuntimeError(f"videos.list error: {response.status_code}")
            
    it = response.json().get("items", []) [0]
    vid = it.get("id")
    sn = it.get("snippet", {})
    st = it.get("statistics", {})
    td = it.get("topicDetails", {})
    status = it.get("status", {})
    bs = it.get("brandingSettings", {})
    
    channel_meta = {
        "id": vid,
        "title": sn.get("title"),
        "description": sn.get("description"),
        "publishedAt": sn.get("publishedAt"),
        "country": sn.get("country"),
        "viewCount": st.get("viewCount"),
        "subscriberCount": st.get("subscriberCount"),
        "hiddenSubscriberCount": st.get("hiddenSubscriberCount"),
        "videoCount": st.get("videoCount"),
        "topicIds": td.get("topicIds"),
        "topicCategories": td.get("topicCategories"),
        "privacyStatus": td.get("privacyStatus"),
        "isLinked": td.get("isLinked"),
        "longUploadsStatus": td.get("longUploadsStatus"),
        "madeForKids": td.get("madeForKids"),
        "branding_title": bs.get("channel").get("title"),
        "branding_description": bs.get("channel").get("description"),
        "branding_keywords": bs.get("channel").get("keywords"),
        "trackingAnalyticsAccountId": bs.get("channel").get("trackingAnalyticsAccountId"),
        "unsubscribedTrailer": bs.get("channel").get("unsubscribedTrailer"),
        "country": bs.get("channel").get("country")
    }

    # Convert dictionary into DataFrame
    df = pd.DataFrame([channel_meta])
    return df
    
        

    


def get_channel_videos_table(channel_id: str, api_key: str, max_results: int = 200) -> pd.DataFrame:
    """
    Fetch recent videos for a YouTube channel and return a DataFrame with
    columns: [Index, Video Upload Date, Elapsed time from most recent upload, Video Duration].

    Notes
    -----
    - "Video Upload Date" is the RFC3339 timestamp string (UTC, with trailing 'Z').
    - "Elapsed time from most recent upload" is expressed in days (float), where the
      most recent upload has 0.0.
    - "Video Duration" is the duration in seconds (int).
    - `channel_id` may be a channel ID (e.g., 'UC...') or a @handle. We first try
      channels.list with id=, then fall back to forHandle=.
    - Up to `max_results` items will be returned (subject to API pagination limits).
    """
    base = "https://www.googleapis.com/youtube/v3"

    def _channels_list_by_id_or_handle(cid: str) -> dict:
        # Try by id
        r = requests.get(
            f"{base}/channels",
            params={
                "part": "contentDetails",
                "id": cid,
                "key": api_key,
            },
            timeout=30,
        )
        if r.status_code == 200 and r.json().get("items"):
            return r.json()["items"][0]
        # Fallback: by handle (best-effort; some API versions may not support forHandle)
        r2 = requests.get(
            f"{base}/channels",
            params={
                "part": "contentDetails",
                "forHandle": cid,
                "key": api_key,
            },
            timeout=30,
        )
        if r2.status_code == 200 and r2.json().get("items"):
            return r2.json()["items"][0]
        raise RuntimeError("Channel not found or API error while resolving channel.")

    def _iso8601_duration_to_seconds(s: str) -> int:
        # Minimal ISO8601 duration parser for forms like 'PT#H#M#S', 'PT#M#S', 'PT#S'
        # We avoid external deps; if any part is missing, treat as 0.
        if not s or not s.startswith("P"):
            return 0
        # Strip leading 'P' and split on 'T'
        tpart = s.split("T", 1)[1] if "T" in s else ""
        hours = minutes = seconds = 0
        num = ""
        for ch in tpart:
            if ch.isdigit():
                num += ch
            else:
                if ch == "H":
                    hours = int(num or 0)
                elif ch == "M":
                    minutes = int(num or 0)
                elif ch == "S":
                    seconds = int(num or 0)
                num = ""
        return hours * 3600 + minutes * 60 + seconds

    # 1) Resolve uploads playlist id
    ch_obj = _channels_list_by_id_or_handle(channel_id)
    uploads_pl = (
        ch_obj.get("contentDetails", {})
        .get("relatedPlaylists", {})
        .get("uploads")
    )
    if not uploads_pl:
        raise RuntimeError("Could not resolve uploads playlist for the channel.")

    # 2) Iterate playlistItems to collect (videoId, publishedAt)
    vids: list[dict] = []
    page_token = None
    fetched = 0
    while True:
        params = {
            "part": "contentDetails,snippet",
            "playlistId": uploads_pl,
            "maxResults": min(50, max_results - fetched),
            "key": api_key,
        }
        if page_token:
            params["pageToken"] = page_token
        r = requests.get(f"{base}/playlistItems", params=params, timeout=30)
        if r.status_code != 200:
            raise RuntimeError(f"playlistItems error: {r.status_code}")
        data = r.json()
        for it in data.get("items", []):
            cd = it.get("contentDetails", {})
            sn = it.get("snippet", {})
            vid = cd.get("videoId")
            published_at = sn.get("publishedAt") or cd.get("videoPublishedAt")
            if vid and published_at:
                vids.append({"videoId": vid, "publishedAt": published_at})
                fetched += 1
                if fetched >= max_results:
                    break
        if fetched >= max_results:
            break
        page_token = data.get("nextPageToken")
        if not page_token:
            break

    if not vids:
        return pd.DataFrame(columns=[
            "Index",
            "Video Upload Date",
            "Elapsed time from most recent upload",
            "Video Duration",
            "title",
            "description",
            "tags",
            "categoryId",
            "caption",
            "lisencedContent",
            "containsSyntheticMedia",
            "viewCount",
            "likeCount",
            "dislikeCount",
            "favoriteCount",
            "commentCount",
            "hasPaidProductPlacement",
            "topicIds",
            "relevantTopicIds",
            "topicCategories"
        ])

    # 3) Batch fetch durations via videos.list
    video_meta: dict = {}
    for i in range(0, len(vids), 50):
        chunk = vids[i:i+50]
        ids = ",".join(v["videoId"] for v in chunk)
        r = requests.get(
            f"{base}/videos",
            params={
                "part": "contentDetails,statistics,status,topicDetails,snippet",
                "id": ids,
                "key": api_key,
            },
            timeout=30,
        )
        if r.status_code != 200:
            raise RuntimeError(f"videos.list error: {r.status_code}")
        
        for it in r.json().get("items", []):
            vid = it.get("id")
            sn = it.get("snippet", {})
            cd = it.get("contentDetails", {})
            st = it.get("statistics", {})
            td = it.get("topicDetails", {})
            status = it.get("status", {})

            video_meta[vid] = {
            "title": sn.get("title"),
            "description": sn.get("description"),
            "tags": sn.get("tags", []),
            "categoryId": sn.get("categoryId"),
            "caption": cd.get("caption"),
            "licensedContent": cd.get("licensedContent"),
            "containsSyntheticMedia": cd.get("containsSyntheticMedia"),
            "viewCount": st.get("viewCount"),
            "likeCount": st.get("likeCount"),
            "dislikeCount": st.get("dislikeCount"),
            "favoriteCount": st.get("favoriteCount"),
            "commentCount": st.get("commentCount"),
            "hasPaidProductPlacement": status.get("madeForKids"),  # or check paidProductPlacement
            "topicIds": td.get("topicIds"),
            "relevantTopicIds": td.get("relevantTopicIds"),
            "topicCategories": td.get("topicCategories"),
            "Video Duration": _iso8601_duration_to_seconds(cd.get("duration")),
            }


    df = pd.DataFrame(vids)
    df["Video Upload Date"] = pd.to_datetime(df["publishedAt"], utc=True).dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    # Merge metadata
    meta_df = pd.DataFrame.from_dict(video_meta, orient="index").reset_index().rename(columns={"index": "videoId"})
    
    df = df.merge(meta_df, on="videoId", how="left")

    # Sort, compute elapsed days
    df = df.sort_values("Video Upload Date", ascending=False).reset_index(drop=True)
    if len(df) > 0:
        most_recent_ts = pd.to_datetime(df.loc[0, "Video Upload Date"], utc=True)
        df["Elapsed time from most recent upload"] = (
            most_recent_ts - pd.to_datetime(df["Video Upload Date"], utc=True)
        ).dt.total_seconds() / 86400.0
    else:
        df["Elapsed time from most recent upload"] = []

    # Final clean shape
    df_out = df.assign(Index=range(1, len(df) + 1))

    return df_out

def get_channels_longform_videos_table(channel_id: str, api_key: str, max_results: int = 200) -> pd.DataFrame:
    """
    Fetch recent longform videos for a YouTube channel and return a DataFrame with
    columns: [Index, Video Upload Date, Elapsed time from most recent upload, Video Duration].

    Notes
    -----
    Same as get_channel_videos_table except modifies uploads playlist ID for longform content.
    """
    base = "https://www.googleapis.com/youtube/v3"

    def _channels_list_by_id_or_handle(cid: str) -> dict:
        # Try by id
        r = requests.get(
            f"{base}/channels",
            params={
                "part": "contentDetails",
                "id": cid,
                "key": api_key,
            },
            timeout=30,
        )
        if r.status_code == 200 and r.json().get("items"):
            return r.json()["items"][0]
        # Fallback: by handle (best-effort; some API versions may not support forHandle)
        r2 = requests.get(
            f"{base}/channels",
            params={
                "part": "contentDetails",
                "forHandle": cid,
                "key": api_key,
            },
            timeout=30,
        )
        if r2.status_code == 200 and r2.json().get("items"):
            return r2.json()["items"][0]
        raise RuntimeError("Channel not found or API error while resolving channel.")

    def _iso8601_duration_to_seconds(s: str) -> int:
        # Minimal ISO8601 duration parser for forms like 'PT#H#M#S', 'PT#M#S', 'PT#S'
        # We avoid external deps; if any part is missing, treat as 0.
        if not s or not s.startswith("P"):
            return 0
        # Strip leading 'P' and split on 'T'
        tpart = s.split("T", 1)[1] if "T" in s else ""
        hours = minutes = seconds = 0
        num = ""
        for ch in tpart:
            if ch.isdigit():
                num += ch
            else:
                if ch == "H":
                    hours = int(num or 0)
                elif ch == "M":
                    minutes = int(num or 0)
                elif ch == "S":
                    seconds = int(num or 0)
                num = ""
        return hours * 3600 + minutes * 60 + seconds

    # 1) Resolve uploads playlist id with modification for longform
    ch_obj = _channels_list_by_id_or_handle(channel_id)
    uploads_pl = (
        ch_obj.get("contentDetails", {})
        .get("relatedPlaylists", {})
        .get("uploads")
    )
    if uploads_pl and len(uploads_pl) > 2:
        uploads_pl = "UULF" + uploads_pl[2:]
    else:
        raise RuntimeError("Could not resolve uploads playlist for longform content.")

    # 2) Iterate playlistItems to collect (videoId, publishedAt)
    vids: list[dict] = []
    page_token = None
    fetched = 0
    while True:
        params = {
            "part": "contentDetails,snippet",
            "playlistId": uploads_pl,
            "maxResults": min(50, max_results - fetched),
            "key": api_key,
        }
        if page_token:
            params["pageToken"] = page_token
        r = requests.get(f"{base}/playlistItems", params=params, timeout=30)
        if r.status_code != 200:
            raise RuntimeError(f"playlistItems error: {r.status_code}")
        data = r.json()
        for it in data.get("items", []):
            cd = it.get("contentDetails", {})
            sn = it.get("snippet", {})
            vid = cd.get("videoId")
            published_at = sn.get("publishedAt") or cd.get("videoPublishedAt")
            if vid and published_at:
                vids.append({"videoId": vid, "publishedAt": published_at})
                fetched += 1
                if fetched >= max_results:
                    break
        if fetched >= max_results:
            break
        page_token = data.get("nextPageToken")
        if not page_token:
            break

    if not vids:
        return pd.DataFrame(columns=[
            "Index",
            "Video Upload Date",
            "Elapsed time from most recent upload",
            "Video Duration",
            "title",
            "description",
            "tags",
            "categoryId",
            "caption",
            "lisencedContent",
            "containsSyntheticMedia",
            "viewCount",
            "likeCount",
            "dislikeCount",
            "favoriteCount",
            "commentCount",
            "hasPaidProductPlacement",
            "topicIds",
            "relevantTopicIds",
            "topicCategories"
        ])

    # 3) Batch fetch durations via videos.list
    video_meta: dict = {}
    for i in range(0, len(vids), 50):
        chunk = vids[i:i+50]
        ids = ",".join(v["videoId"] for v in chunk)
        r = requests.get(
            f"{base}/videos",
            params={
                "part": "contentDetails,statistics,status,topicDetails,snippet",
                "id": ids,
                "key": api_key,
            },
            timeout=30,
        )
        if r.status_code != 200:
            raise RuntimeError(f"videos.list error: {r.status_code}")
        
        for it in r.json().get("items", []):
            vid = it.get("id")
            sn = it.get("snippet", {})
            cd = it.get("contentDetails", {})
            st = it.get("statistics", {})
            td = it.get("topicDetails", {})
            status = it.get("status", {})

            video_meta[vid] = {
            "title": sn.get("title"),
            "description": sn.get("description"),
            "tags": sn.get("tags", []),
            "categoryId": sn.get("categoryId"),
            "caption": cd.get("caption"),
            "licensedContent": cd.get("licensedContent"),
            "containsSyntheticMedia": cd.get("containsSyntheticMedia"),
            "viewCount": st.get("viewCount"),
            "likeCount": st.get("likeCount"),
            "dislikeCount": st.get("dislikeCount"),
            "favoriteCount": st.get("favoriteCount"),
            "commentCount": st.get("commentCount"),
            "hasPaidProductPlacement": status.get("madeForKids"),  # or check paidProductPlacement
            "topicIds": td.get("topicIds"),
            "relevantTopicIds": td.get("relevantTopicIds"),
            "topicCategories": td.get("topicCategories"),
            "Video Duration": _iso8601_duration_to_seconds(cd.get("duration")),
            }


    df = pd.DataFrame(vids)
    df["Video Upload Date"] = pd.to_datetime(df["publishedAt"], utc=True).dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    # Merge metadata
    meta_df = pd.DataFrame.from_dict(video_meta, orient="index").reset_index().rename(columns={"index": "videoId"})
    
    df = df.merge(meta_df, on="videoId", how="left")

    # Sort, compute elapsed days
    df = df.sort_values("Video Upload Date", ascending=False).reset_index(drop=True)
    if len(df) > 0:
        most_recent_ts = pd.to_datetime(df.loc[0, "Video Upload Date"], utc=True)
        df["Elapsed time from most recent upload"] = (
            most_recent_ts - pd.to_datetime(df["Video Upload Date"], utc=True)
        ).dt.total_seconds() / 86400.0
    else:
        df["Elapsed time from most recent upload"] = []

    # Final clean shape
    df_out = df.assign(Index=range(1, len(df) + 1))

    return df_out

    
import pandas as pd
import numpy as np
import math
from typing import Union, Tuple, Dict

def is_channel_flagged(
    df: pd.DataFrame,
    *,
    ts_col: str = "Video Upload Date",
    tz_out: str = "America/New_York",
    windows: Tuple[int, ...] = (7, 14, 30),
    alpha: float = 1e-6,
    min_history_days: int = 60,
    return_details: bool = False
) -> Union[bool, Tuple[bool, Dict]]:
    """
    Detects sustained, statistically extreme upload bursts relative to a channel's
    own baseline. Returns True if flagged, else False.

    How it works (single-channel):
      1) Parse timestamps, build a 0-filled daily count series.
      2) Use all days EXCEPT the final max(windows) days as the baseline period.
      3) For each window in `windows`, compute Poisson upper-tail p-value for the
         last window's total count under the baseline mean λ (per day).
      4) Flag True if at least two windows are significant at `alpha`,
         OR any window is extremely significant at `alpha/10`.

    Parameters
    ----------
    df : pd.DataFrame
        Must contain a timestamp column `ts_col` with RFC3339 '...Z' strings.
    ts_col : str
        Name of the timestamp column.
    tz_out : str
        IANA timezone for local date bucketing (e.g., 'America/New_York').
    windows : tuple[int, ...]
        Window sizes (days) to test at the end of the series.
    alpha : float
        Significance threshold for each window.
    min_history_days : int
        Require at least this many days in the baseline segment; otherwise returns False.
    return_details : bool
        If True, returns (flag: bool, details: dict).

    Returns
    -------
    bool
        True if flagged, else False.
    (bool, dict) if return_details=True
        dict includes baseline λ, φ, p-values, and counts.
    """
    if ts_col not in df.columns:
        raise KeyError(f"Missing column: {ts_col}")

    # --- helpers ---
    def parse_rfc3339_utc(series: pd.Series) -> pd.DatetimeIndex:
        return pd.to_datetime(series, utc=True, errors="raise")

    def counts_per_day_localized(ts_utc: pd.Series) -> pd.DataFrame:
        ts_local = ts_utc.dt.tz_convert(tz_out)
        dates = ts_local.dt.date
        g = dates.value_counts().sort_index().rename("count").to_frame()
        # fill missing days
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
        """P[X >= k] for X~Poisson(mu). Exact for mu<=50; normal tail approx otherwise."""
        if k <= 0:
            return 1.0
        if mu <= 0:
            return 0.0
        if mu <= 50:
            pmf = math.exp(-mu)
            cdf = pmf
            for x in range(1, k):
                pmf *= mu / x
                cdf += pmf
                if 1.0 - cdf < 1e-15:
                    break
            return max(0.0, min(1.0, 1.0 - cdf))
        z = (k - 0.5 - mu) / math.sqrt(mu)
        Phi = 0.5 * (1 + math.erf(z / math.sqrt(2)))
        return max(0.0, min(1.0, 1.0 - Phi))

    # --- build daily counts ---
    ts_utc = parse_rfc3339_utc(df[ts_col]).sort_values()
    if ts_utc.empty:
        return (False, {"reason": "no timestamps"}) if return_details else False

    daily = counts_per_day_localized(ts_utc)
    n_days = len(daily)
    if n_days < max(windows) + max(min_history_days, 1):
        # Not enough history to form a reliable baseline.
        details = {"reason": "insufficient_history", "n_days": n_days}
        return (False, details) if return_details else False

    # --- split baseline vs. evaluation segment ---
    Wmax = max(windows)
    base = daily.iloc[:-Wmax]
    eval_seg = daily.iloc[-Wmax:]  # we'll re-sum varying tails from within this

    # sanity: require baseline length
    if len(base) < min_history_days:
        details = {"reason": "baseline_too_short", "baseline_days": len(base)}
        return (False, details) if return_details else False

    lam_base = fit_poisson_lambda(base["count"])
    phi_base = overdispersion_ratio(base["count"])

    # --- compute p-values for each trailing window ---
    counts_eval = eval_seg["count"].to_numpy()
    pvals = {}
    k_counts = {}
    hits = 0
    for W in windows:
        k = int(counts_eval[-W:].sum())
        mu = lam_base * W
        p = poisson_tail_pvalue(k, mu)
        pvals[W] = float(p)
        k_counts[W] = int(k)
        if p < alpha:
            hits += 1

    flag = (hits >= 2) or any(p < alpha / 10.0 for p in pvals.values())

    if return_details:
        details = {
            "flag": bool(flag),
            "alpha": float(alpha),
            "windows": tuple(int(w) for w in windows),
            "baseline_lambda_day": float(lam_base),
            "baseline_phi": float(phi_base),
            "pvals": pvals,
            "window_counts": k_counts,
            "baseline_days": int(len(base)),
            "total_days": int(n_days),
        }
        return flag, details
    return flag

def get_channel_shorts_videos_table(channel_id: str, api_key: str, max_results: int = 200) -> pd.DataFrame:
    """
    Fetch recent shortform videos for a YouTube channel and return a DataFrame with
    columns: [Index, Video Upload Date, Elapsed time from most recent upload, Video Duration].

    Notes
    -----
    Same as get_channel_videos_table except modifies uploads playlist ID for shortform content.
    """
    base = "https://www.googleapis.com/youtube/v3"

    def _channels_list_by_id_or_handle(cid: str) -> dict:
        # Try by id
        r = requests.get(
            f"{base}/channels",
            params={
                "part": "contentDetails",
                "id": cid,
                "key": api_key,
            },
            timeout=30,
        )
        if r.status_code == 200 and r.json().get("items"):
            return r.json()["items"][0]
        # Fallback: by handle (best-effort; some API versions may not support forHandle)
        r2 = requests.get(
            f"{base}/channels",
            params={
                "part": "contentDetails",
                "forHandle": cid,
                "key": api_key,
            },
            timeout=30,
        )
        if r2.status_code == 200 and r2.json().get("items"):
            return r2.json()["items"][0]
        raise RuntimeError("Channel not found or API error while resolving channel.")

    def _iso8601_duration_to_seconds(s: str) -> int:
        # Minimal ISO8601 duration parser for forms like 'PT#H#M#S', 'PT#M#S', 'PT#S'
        # We avoid external deps; if any part is missing, treat as 0.
        if not s or not s.startswith("P"):
            return 0
        # Strip leading 'P' and split on 'T'
        tpart = s.split("T", 1)[1] if "T" in s else ""
        hours = minutes = seconds = 0
        num = ""
        for ch in tpart:
            if ch.isdigit():
                num += ch
            else:
                if ch == "H":
                    hours = int(num or 0)
                elif ch == "M":
                    minutes = int(num or 0)
                elif ch == "S":
                    seconds = int(num or 0)
                num = ""
        return hours * 3600 + minutes * 60 + seconds

    # 1) Resolve uploads playlist id with modification for shortform
    ch_obj = _channels_list_by_id_or_handle(channel_id)
    uploads_pl = (
        ch_obj.get("contentDetails", {})
        .get("relatedPlaylists", {})
        .get("uploads")
    )
    if uploads_pl and len(uploads_pl) > 2:
        uploads_pl = "UUSH" + uploads_pl[2:]
    else:
        raise RuntimeError("Could not resolve uploads playlist for shortform content.")

    # 2) Iterate playlistItems to collect (videoId, publishedAt)
    vids: list = []
    page_token = None
    fetched = 0
    while True:
        params = {
            "part": "contentDetails,snippet",
            "playlistId": uploads_pl,
            "maxResults": min(50, max_results - fetched),
            "key": api_key,
        }
        if page_token:
            params["pageToken"] = page_token
        r = requests.get(f"{base}/playlistItems", params=params, timeout=30)
        if r.status_code != 200:
            raise RuntimeError(f"playlistItems error: {r.status_code}")
        data = r.json()
        for it in data.get("items", []):
            cd = it.get("contentDetails", {})
            sn = it.get("snippet", {})
            vid = cd.get("videoId")
            published_at = sn.get("publishedAt") or cd.get("videoPublishedAt")
            if vid and published_at:
                vids.append({"videoId": vid, "publishedAt": published_at})
                fetched += 1
                if fetched >= max_results:
                    break
        if fetched >= max_results:
            break
        page_token = data.get("nextPageToken")
        if not page_token:
            break

    if not vids:
        return pd.DataFrame(columns=[
            "Index",
            "Video Upload Date",
            "Elapsed time from most recent upload",
            "Video Duration",
            "title",
            "description",
            "tags",
            "categoryId",
            "caption",
            "lisencedContent",
            "containsSyntheticMedia",
            "viewCount",
            "likeCount",
            "dislikeCount",
            "favoriteCount",
            "commentCount",
            "hasPaidProductPlacement",
            "topicIds",
            "relevantTopicIds",
            "topicCategories"
        ])

    # 3) Batch fetch durations via videos.list
    video_meta: dict = {}
    for i in range(0, len(vids), 50):
        chunk = vids[i:i+50]
        ids = ",".join(v["videoId"] for v in chunk)
        r = requests.get(
            f"{base}/videos",
            params={
                "part": "contentDetails,statistics,status,topicDetails,snippet",
                "id": ids,
                "key": api_key,
            },
            timeout=30,
        )
        if r.status_code != 200:
            raise RuntimeError(f"videos.list error: {r.status_code}")
        
        for it in r.json().get("items", []):
            vid = it.get("id")
            sn = it.get("snippet", {})
            cd = it.get("contentDetails", {})
            st = it.get("statistics", {})
            td = it.get("topicDetails", {})
            status = it.get("status", {})

            video_meta[vid] = {
            "title": sn.get("title"),
            "description": sn.get("description"),
            "tags": sn.get("tags", []),
            "categoryId": sn.get("categoryId"),
            "caption": cd.get("caption"),
            "licensedContent": cd.get("licensedContent"),
            "containsSyntheticMedia": cd.get("containsSyntheticMedia"),
            "viewCount": st.get("viewCount"),
            "likeCount": st.get("likeCount"),
            "dislikeCount": st.get("dislikeCount"),
            "favoriteCount": st.get("favoriteCount"),
            "commentCount": st.get("commentCount"),
            "hasPaidProductPlacement": status.get("madeForKids"),  # or check paidProductPlacement
            "topicIds": td.get("topicIds"),
            "relevantTopicIds": td.get("relevantTopicIds"),
            "topicCategories": td.get("topicCategories"),
            "Video Duration": _iso8601_duration_to_seconds(cd.get("duration")),
            }


    df = pd.DataFrame(vids)
    df["Video Upload Date"] = pd.to_datetime(df["publishedAt"], utc=True).dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    # Merge metadata
    meta_df = pd.DataFrame.from_dict(video_meta, orient="index").reset_index().rename(columns={"index": "videoId"})
    
    df = df.merge(meta_df, on="videoId", how="left")

    # Sort, compute elapsed days
    df = df.sort_values("Video Upload Date", ascending=False).reset_index(drop=True)
    most_recent_ts = pd.to_datetime(df.loc[0, "Video Upload Date"], utc=True)
    df["Elapsed time from most recent upload"] = (
        most_recent_ts - pd.to_datetime(df["Video Upload Date"], utc=True)
    ).dt.total_seconds() / 86400.0

    # Final clean shape
    df_out = df.assign(Index=range(1, len(df) + 1))

    return df_out