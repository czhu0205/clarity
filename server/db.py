from __future__ import annotations

import asyncio
import logging
import math
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from .config import Settings, get_settings

logger = logging.getLogger("clarity.supabase")

try:
    from supabase import Client, create_client
except ImportError:  # pragma: no cover - handled gracefully at runtime
    Client = None  # type: ignore


@dataclass(frozen=True)
class PredictionLog:
    is_ai: bool  # True = AI channel, False = non-AI
    confidence: float  # 0.0-1.0
    model_version: str
    youtube_channel_id: str  # YouTube UC... channel ID (external identifier)
    channel_handle: Optional[str]  # @handle or None
    context: Optional[Dict[str, Any]]  # Small metadata only, e.g. {"source": "batch_ingest"}


class SupabaseGateway:
    """
    Thin async wrapper around the Supabase Python client for persistence duties.

    The gateway is optional: if configuration or the dependency is missing, calls
    no-op and emit debug logs instead of raising.
    """

    def __init__(self, settings: Settings | None = None) -> None:
        settings = settings or get_settings()
        self._settings = settings
        self._client: Optional[Client] = None
        if settings.supabase_url and settings.supabase_service_role_key and Client is not None:
            try:
                self._client = create_client(settings.supabase_url, settings.supabase_service_role_key)
            except Exception as exc:  # pragma: no cover
                logger.error("Failed to initialize Supabase client: %s", exc)
                self._client = None
        else:
            if Client is None:
                logger.info("Supabase Python SDK not installed; persistence disabled.")
            else:
                logger.info("Supabase credentials missing; persistence disabled.")

    @property
    def enabled(self) -> bool:
        return self._client is not None

    async def get_or_create_channel(
        self,
        *,
        youtube_channel_id: str,
        handle: Optional[str] = None,
        channel_metadata: Optional[Dict[str, Any]] = None,
        feature_vector: Optional[Dict[str, float]] = None,
    ) -> Optional[str]:
        """
        Get or create a channel record and return its UUID.
        
        Args:
            youtube_channel_id: YouTube UC... channel ID (required, unique)
            handle: @handle or None
            channel_metadata: Full YouTube metadata (title, description, etc.)
            feature_vector: Numeric features for the model
            
        Returns:
            UUID string of the channel record, or None if disabled/failed
        """
        if not self.enabled:
            return None
        if not youtube_channel_id:
            raise ValueError("youtube_channel_id is required")
        
        # Try to get existing channel
        query = self._client.table(self._settings.supabase_channels_table).select("id")  # type: ignore[union-attr]
        query = query.eq("youtube_channel_id", youtube_channel_id).limit(1)
        
        try:
            response = await self._execute_with_retry(lambda: query.execute())
            data = getattr(response, "data", None)
            if isinstance(data, list) and data:
                return data[0].get("id")
        except Exception as exc:
            logger.warning("Failed fetching channel: %s", exc)
        
        # Channel doesn't exist, create it
        payload: Dict[str, Any] = {
            "youtube_channel_id": youtube_channel_id,
        }
        if handle is not None:
            payload["handle"] = handle
        if channel_metadata is not None:
            payload["channel_metadata"] = channel_metadata
        if feature_vector is not None:
            payload["feature_vector"] = feature_vector
        
        try:
            response = await self._execute_with_retry(
                lambda: self._client.table(self._settings.supabase_channels_table)  # type: ignore[union-attr]
                .insert(payload)
                .execute()
            )
            data = getattr(response, "data", None)
            if isinstance(data, list) and data:
                return data[0].get("id")
        except Exception as exc:
            logger.error("Failed creating channel: %s", exc)
            return None
        
        return None

    async def log_prediction(self, log: PredictionLog) -> None:
        """
        Log a prediction to channel_predictions table.
        
        First gets or creates the channel record, then inserts the prediction.
        """
        if not self.enabled:
            logger.debug("Skipping Supabase log (gateway disabled).")
            return
        
        # Get or create channel to get its UUID
        channel_uuid = await self.get_or_create_channel(
            youtube_channel_id=log.youtube_channel_id,
            handle=log.channel_handle,
        )
        
        if not channel_uuid:
            logger.warning("Failed to get/create channel for prediction logging")
            return
        
        # Insert prediction
        payload = {
            "channel_id": channel_uuid,
            "is_ai": log.is_ai,
            "confidence": log.confidence,
            "model_version": log.model_version,
            "context": log.context,
        }
        
        await self._execute_with_retry(
            lambda: self._client.table(self._settings.supabase_predictions_table).insert(payload).execute()  # type: ignore[union-attr]
        )

    async def get_channel(
        self,
        *,
        youtube_channel_id: str | None = None,
        handle: str | None = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Get a channel record by youtube_channel_id or handle.
        
        Returns:
            Channel record dict with id, youtube_channel_id, handle, channel_metadata, feature_vector
        """
        if not self.enabled:
            return None
        if not youtube_channel_id and not handle:
            return None
        
        query = self._client.table(self._settings.supabase_channels_table).select("*")  # type: ignore[union-attr]
        if youtube_channel_id:
            query = query.eq("youtube_channel_id", youtube_channel_id)
        elif handle:
            query = query.eq("handle", handle)
        
        response = await self._execute_with_retry(lambda: query.limit(1).execute())
        data = getattr(response, "data", None)
        if isinstance(data, list) and data:
            return data[0]
        return None

    async def get_cached_analysis(
        self, *, youtube_channel_id: str | None = None, handle: str | None = None
    ) -> Optional[Dict[str, Any]]:
        """
        Retrieve cached channel analysis from Supabase if available.
        Returns None if not found, otherwise returns dict with channel and latest prediction.
        """
        if not self.enabled:
            return None
        if not youtube_channel_id and not handle:
            return None
        
        # Get channel
        channel = await self.get_channel(youtube_channel_id=youtube_channel_id, handle=handle)
        if not channel:
            return None
        
        channel_uuid = channel.get("id")
        if not channel_uuid:
            return None
        
        # Get latest prediction from channel_predictions
        query = self._client.table(self._settings.supabase_predictions_table).select("*")  # type: ignore[union-attr]
        query = query.eq("channel_id", channel_uuid)
        # Order by created_at descending to get most recent prediction
        query = query.order("created_at", desc=True).limit(1)  # type: ignore[call-overload]
        
        try:
            response = await self._execute_with_retry(lambda: query.execute())
            data = getattr(response, "data", None)
            prediction_data = data[0] if isinstance(data, list) and data else None
        except Exception:
            prediction_data = None
        
        if not prediction_data:
            return None
        
        # Reconstruct the cached analysis
        # Handle None values safely
        channel_metadata = channel.get("channel_metadata") or {}
        if not isinstance(channel_metadata, dict):
            channel_metadata = {}
        
        feature_vector_raw = channel.get("feature_vector") or {}
        if not isinstance(feature_vector_raw, dict):
            feature_vector_raw = {}
        
        # Filter out non-numeric values (like string 'None') and convert to float
        feature_vector = {}
        for key, value in feature_vector_raw.items():
            if value is None:
                continue
            # Skip string 'None' values
            if isinstance(value, str) and value.lower() == 'none':
                continue
            try:
                float_val = float(value)
                if not (math.isnan(float_val) or math.isinf(float_val)):
                    feature_vector[key] = float_val
            except (TypeError, ValueError):
                # Skip non-numeric values
                continue
        
        # Convert is_ai boolean to pred int (1 = AI, 0 = non-AI) for compatibility
        is_ai = prediction_data.get("is_ai", False)
        pred = 1 if is_ai else 0
        
        return {
            "traits": {
                "channel_name": channel.get("handle") or handle,
                "id": channel.get("youtube_channel_id") or youtube_channel_id,
                **channel_metadata,  # All channel metadata
            },
            "features": feature_vector,
            "prediction": {
                "pred": pred,
                "proba": prediction_data.get("confidence", 0.0),
                "features": feature_vector,
            },
            "cached": True,
        }

    async def upsert_channel(
        self,
        youtube_channel_id: str,
        *,
        handle: Optional[str] = None,
        channel_metadata: Optional[Dict[str, Any]] = None,
        feature_vector: Optional[Dict[str, float]] = None,
        tags: Optional[list[str]] = None,
    ) -> None:
        """
        Upsert a channel record in the channels table.
        
        Args:
            youtube_channel_id: YouTube UC... channel ID (required, unique key)
            handle: @handle or None
            channel_metadata: Full YouTube metadata (title, description, topics, etc.)
            feature_vector: Numeric features used for the model
            tags: Optional tags array
        """
        if not self.enabled:
            logger.debug("Skipping Supabase channel upsert (gateway disabled).")
            return
        
        if not youtube_channel_id:
            raise ValueError("youtube_channel_id is required")
        
        payload: Dict[str, Any] = {
            "youtube_channel_id": youtube_channel_id,
        }
        
        if handle is not None:
            payload["handle"] = handle
        if channel_metadata is not None:
            payload["channel_metadata"] = channel_metadata
        if feature_vector is not None:
            payload["feature_vector"] = feature_vector
        if tags is not None:
            payload["tags"] = tags

        def _run():
            query = self._client.table(self._settings.supabase_channels_table)  # type: ignore[union-attr]
            return query.upsert(payload, on_conflict="youtube_channel_id").execute()

        await self._execute_with_retry(_run)

    async def list_blocked_channels(
        self,
        *,
        limit: int = 100,
        min_confidence: float = 0.0,
    ) -> List[Dict[str, Any]]:
        """
        List channels that are flagged as AI/low-effort (is_ai=True).
        
        Returns channels with their latest prediction, ordered by most recent.
        """
        if not self.enabled:
            logger.debug("Skipping Supabase query (gateway disabled).")
            return []
        
        try:
            # Query predictions where is_ai=True
            query = (
                self._client.table(self._settings.supabase_predictions_table)
                .select("*")
                .eq("is_ai", True)
                .gte("confidence", min_confidence)
                .order("created_at", desc=True)
                .limit(limit)
            )
            
            response = await self._execute_with_retry(lambda: query.execute())
            data = getattr(response, "data", None)
            
            if not isinstance(data, list):
                return []
            
            # Get unique channel UUIDs and fetch channel info
            channel_uuids = list(set(pred.get("channel_id") for pred in data if pred.get("channel_id")))
            if not channel_uuids:
                return []
            
            # Fetch channels in batch
            channels_query = (
                self._client.table(self._settings.supabase_channels_table)
                .select("id, youtube_channel_id, handle, channel_metadata")
                .in_("id", channel_uuids)
            )
            channels_response = await self._execute_with_retry(lambda: channels_query.execute())
            channels_data = getattr(channels_response, "data", None)
            if not isinstance(channels_data, list):
                channels_data = []
            
            # Create a lookup map
            channels_map = {ch.get("id"): ch for ch in channels_data}
            
            # Combine predictions with channel info
            results = []
            for pred in data:
                channel_uuid = pred.get("channel_id")
                channel = channels_map.get(channel_uuid, {}) if channel_uuid else {}
                
                results.append({
                    "channel_id": channel.get("youtube_channel_id"),
                    "handle": channel.get("handle"),
                    "channel_metadata": channel.get("channel_metadata", {}),
                    "is_ai": pred.get("is_ai", False),
                    "confidence": pred.get("confidence", 0.0),
                    "model_version": pred.get("model_version"),
                    "predicted_at": pred.get("created_at"),
                    "context": pred.get("context"),
                })
            
            return results
        except Exception as exc:
            logger.error("Failed to list blocked channels: %s", exc)
            return []

    async def _execute_with_retry(self, func, *, retries: int = 3, base_delay: float = 0.25):
        last_exc: Optional[Exception] = None
        for attempt in range(retries):
            try:
                return await asyncio.to_thread(func)
            except Exception as exc:  # pragma: no cover - dependent on network stack
                last_exc = exc
                wait = base_delay * (2**attempt)
                logger.warning("Supabase call failed (attempt %d/%d): %s", attempt + 1, retries, exc)
                await asyncio.sleep(wait)
        if last_exc:
            raise RuntimeError("Supabase operation failed after retries") from last_exc


__all__ = ["SupabaseGateway", "PredictionLog"]
