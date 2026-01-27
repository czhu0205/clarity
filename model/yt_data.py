"""
YouTube channel data fetcher for Clarity AI detection.

This module provides a lightweight function to fetch channel metadata
and recent video statistics from the YouTube API with minimal API calls.
"""

from __future__ import annotations

import logging
from collections import Counter
from datetime import datetime
from typing import Any, Dict, List, Optional
import re

import isodate
import numpy as np
import pandas as pd
import requests

logger = logging.getLogger("clarity.yt_data")

# Features that require log transform (matching training preprocessing)
LOG_TRANSFORM_COLS = [
    "sub_count",
    "video_count",
    "view_count",
    "avg_view_count_recent",
    "avg_like_count_recent",
    "avg_comment_count_recent",
]


def get_yt_data(handle: str, api_key: str, timeout: int = 10) -> Optional[Dict[str, Any]]:
    """
    Robust fetcher for channel metadata and upload frequency.
    
    Makes 3 YouTube API calls:
    1. channels.list - Get channel info and uploads playlist ID
    2. playlistItems.list - Get recent video IDs
    3. videos.list - Get detailed video statistics
    
    Args:
        handle: YouTube channel handle (with or without @ prefix)
        api_key: YouTube Data API v3 key
        timeout: Request timeout in seconds
    
    Returns:
        Dictionary with 17 base features, or None if fetch fails.
    """
    # Clean handle: remove leading @ or / and whitespace
    clean_handle = handle.strip().lstrip("@").lstrip("/")

    try:
        # A. Get Channel Info
        c_url = "https://www.googleapis.com/youtube/v3/channels"
        c_params = {
            "part": "snippet,statistics,contentDetails,topicDetails",
            "key": api_key,
        }

        # Check if handle looks like a Channel ID (UC...)
        # Standard ID is "UC" + 22 chars (base64-like)
        if re.match(r"^UC[\w-]{22}$", clean_handle):
            c_params["id"] = clean_handle
        else:
            c_params["forHandle"] = clean_handle

        res = requests.get(c_url, params=c_params, timeout=timeout)
        if res.status_code != 200:
            logger.warning("Channel API returned %d for %s", res.status_code, handle)
            return None

        data = res.json()
        if not data.get("items"):
            logger.warning("No channel found for handle: %s", handle)
            return None

        chan = data["items"][0]
        snippet = chan.get("snippet", {})
        stats = chan.get("statistics", {})
        topic_details = chan.get("topicDetails", {})

        playlist_id = (
            chan.get("contentDetails", {})
            .get("relatedPlaylists", {})
            .get("uploads")
        )
        if not playlist_id:
            logger.warning("No uploads playlist for %s", handle)
            return None

        # B. Get Recent Uploads (max 50 items)
        p_url = "https://www.googleapis.com/youtube/v3/playlistItems"
        p_params = {
            "part": "snippet,contentDetails",
            "playlistId": playlist_id,
            "maxResults": 50,
            "key": api_key,
        }

        p_res = requests.get(p_url, params=p_params, timeout=timeout)
        if p_res.status_code == 404:
            # 404 is expected for some channels (no videos, private playlist, etc.)
            # Continue with empty video list - we can still compute features from channel stats
            logger.debug("Playlist API returned 404 for %s (channel may have no videos or private playlist)", handle)
            p_data = {"items": []}
        elif p_res.status_code != 200:
            logger.warning("Playlist API returned %d for %s", p_res.status_code, handle)
            return None
        else:
            p_data = p_res.json()
        
        items = p_data.get("items", [])
        # Allow empty items list (404 case) - we can still compute features from channel stats
        if not items:
            logger.debug("No videos found for %s (may be new channel or no uploads)", handle)
            # Continue with empty list - features can still be computed from channel stats

        # C. Get detailed video info (only if we have videos)
        v_items = []
        if items:
            video_ids = [item["contentDetails"]["videoId"] for item in items]
            v_url = "https://www.googleapis.com/youtube/v3/videos"
            v_params = {
                "part": "contentDetails,statistics,snippet",
                "id": ",".join(video_ids),
                "key": api_key,
            }
            v_res = requests.get(v_url, params=v_params, timeout=timeout)
            if v_res.status_code == 200:
                v_items = v_res.json().get("items", [])

        # Calculate uploads per month
        dates = []
        if items:
            dates = sorted(
                [
                    pd.to_datetime(item["snippet"]["publishedAt"]).tz_localize(None)
                    for item in items
                ]
            )
        if len(dates) > 1:
            days_diff = (dates[-1] - dates[0]).days
            months = max(days_diff / 30.44, 0.1)
            upm = len(dates) / months
        else:
            upm = 0.0

        # Process video statistics
        durations = []
        views = []
        likes = []
        comments = []
        hd_count = 0
        caption_count = 0
        categories = []

        for v in v_items:
            try:
                dur = isodate.parse_duration(
                    v["contentDetails"]["duration"]
                ).total_seconds()
                durations.append(dur)
            except (KeyError, ValueError):
                pass

            v_stats = v.get("statistics", {})
            views.append(int(v_stats.get("viewCount", 0)))
            likes.append(int(v_stats.get("likeCount", 0)))
            comments.append(int(v_stats.get("commentCount", 0)))

            if v["contentDetails"].get("definition") == "hd":
                hd_count += 1
            if v["contentDetails"].get("caption") == "true":
                caption_count += 1

            categories.append(v["snippet"].get("categoryId"))

        avg_dur = float(np.mean(durations)) if durations else 0.0
        avg_views = float(np.mean(views)) if views else 0.0
        avg_likes = float(np.mean(likes)) if likes else 0.0
        avg_comments = float(np.mean(comments)) if comments else 0.0

        total_engagement = sum(likes) + sum(comments)
        total_views = sum(views)
        engagement_rate = total_engagement / total_views if total_views > 0 else 0.0

        top_cat = Counter(categories).most_common(1)[0][0] if categories else None

        # Calculate channel age
        published_at = snippet.get("publishedAt")
        if published_at:
            channel_created = pd.to_datetime(published_at).tz_localize(None)
            channel_age_days = (datetime.now() - channel_created).days
        else:
            channel_age_days = 0

        return {
            "handle": handle,
            "sub_count": int(stats.get("subscriberCount", 0)),
            "video_count": int(stats.get("videoCount", 0)),
            "view_count": int(stats.get("viewCount", 0)),
            "description_len": len(snippet.get("description", "")),
            "uploads_per_month": upm,
            "channel_age_days": channel_age_days,
            "country": snippet.get("country", "Unknown"),
            "topic_count": len(topic_details.get("topicCategories", [])),
            "avg_video_duration": avg_dur,
            "avg_view_count_recent": avg_views,
            "avg_like_count_recent": avg_likes,
            "avg_comment_count_recent": avg_comments,
            "engagement_rate": engagement_rate,
            "hd_ratio": hd_count / len(v_items) if v_items else 0.0,
            "caption_ratio": caption_count / len(v_items) if v_items else 0.0,
            "top_category_id": top_cat,
            # Additional traits for context (not used as features)
            "id": chan.get("id"),
            "title": snippet.get("title"),
            "channel_name": f"@{clean_handle}",
        }
    except Exception as e:
        logger.error("Error fetching %s: %s", handle, e)
        return None


def compute_derived_features(base_features: Dict[str, Any]) -> Dict[str, float]:
    """
    Compute derived features from base features (matching training).
    
    Args:
        base_features: Dictionary from get_yt_data
    
    Returns:
        Dictionary with all 21 model features (no log transform applied yet).
    """
    # Extract base values
    sub_count = float(base_features.get("sub_count", 0))
    video_count = float(base_features.get("video_count", 0))
    view_count = float(base_features.get("view_count", 0))
    channel_age_days = float(base_features.get("channel_age_days", 0))
    avg_view_count_recent = float(base_features.get("avg_view_count_recent", 0))
    avg_like_count_recent = float(base_features.get("avg_like_count_recent", 0))
    avg_comment_count_recent = float(base_features.get("avg_comment_count_recent", 0))

    # Compute derived features (add 1 to avoid division by zero)
    features = {
        # Base features (14 total)
        "sub_count": sub_count,
        "video_count": video_count,
        "view_count": view_count,
        "description_len": float(base_features.get("description_len", 0)),
        "uploads_per_month": float(base_features.get("uploads_per_month", 0)),
        "channel_age_days": channel_age_days,
        "topic_count": float(base_features.get("topic_count", 0)),
        "avg_video_duration": float(base_features.get("avg_video_duration", 0)),
        "avg_view_count_recent": avg_view_count_recent,
        "avg_like_count_recent": avg_like_count_recent,
        "avg_comment_count_recent": avg_comment_count_recent,
        "engagement_rate": float(base_features.get("engagement_rate", 0)),
        "hd_ratio": float(base_features.get("hd_ratio", 0)),
        "caption_ratio": float(base_features.get("caption_ratio", 0)),
        # Derived features (7 total)
        "views_to_comments": avg_view_count_recent / (avg_comment_count_recent + 1),
        "views_to_likes": avg_view_count_recent / (avg_like_count_recent + 1),
        "comments_to_likes": avg_comment_count_recent / (avg_like_count_recent + 1),
        "videos_per_day": video_count / (channel_age_days + 1),
        "views_per_video": view_count / (video_count + 1),
        "subs_per_video": sub_count / (video_count + 1),
        "views_per_sub": view_count / (sub_count + 1),
    }

    return features


def apply_log_transforms(features: Dict[str, float]) -> Dict[str, float]:
    """
    Apply log1p transform to count features (matching training preprocessing).
    
    Args:
        features: Feature dictionary from compute_derived_features
    
    Returns:
        Feature dictionary with log transforms applied to count columns.
    """
    result = dict(features)
    for col in LOG_TRANSFORM_COLS:
        if col in result:
            result[col] = float(np.log1p(result[col]))
    return result


__all__ = [
    "get_yt_data",
    "compute_derived_features",
    "apply_log_transforms",
    "LOG_TRANSFORM_COLS",
]
