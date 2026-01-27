from __future__ import annotations

import logging
import math
import time
from collections import defaultdict
from functools import lru_cache
from typing import Any, Dict

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse

from model.service import ModelService, ModelArtifactNotFound

from .config import Settings, get_settings
from .channel_ingest import ChannelAnalysisError, analyze_channel
from .db import PredictionLog, SupabaseGateway
from .dependencies import get_model_service, get_supabase_gateway
from .schemas import (
    BlockedChannelsResponse,
    ChannelAnalyzeRequest,
    ChannelAnalyzeResponse,
    PredictRequest,
    PredictionResponse,
)

logger = logging.getLogger("clarity.api")

# Log versions at startup to verify correct dependencies
import sklearn
import joblib
import numpy as np
import platform
import sys
import isodate

logger.info(
    "VERSION CHECK: python=%s, sklearn=%s, joblib=%s, numpy=%s, platform=%s",
    sys.version.split()[0],
    sklearn.__version__,
    joblib.__version__,
    np.__version__,
    platform.platform(),
)

print("=== VERSION CHECK ===", flush=True)
print("python:", sys.version, flush=True)
print("sklearn:", sklearn.__version__, flush=True)
print("joblib:", joblib.__version__, flush=True)
print("isodate:", isodate.__version__, flush=True)
print("=====================", flush=True)

# Hard fail if wrong sklearn version
if sklearn.__version__ != "1.7.2":
    raise RuntimeError(f"sklearn version mismatch: {sklearn.__version__} (expected 1.7.2). Check requirements.txt and Dockerfile.")


def sanitize_float(value: Any) -> float:
    try:
        val = float(value)
        if math.isnan(val) or math.isinf(val):
            return 0.0
        return val
    except (TypeError, ValueError):
        return 0.0


def sanitize_dict_floats(data: Any) -> Any:
    """
    Recursively sanitize all float values in a dict/list structure.
    Replaces NaN and Inf with 0.0 to ensure JSON compliance.
    """
    if isinstance(data, dict):
        return {k: sanitize_dict_floats(v) for k, v in data.items()}
    elif isinstance(data, list):
        return [sanitize_dict_floats(item) for item in data]
    elif isinstance(data, float):
        return sanitize_float(data)
    elif isinstance(data, (int, str, bool, type(None))):
        return data
    else:
        # Try to convert to float for numeric types
        try:
            return sanitize_float(data)
        except:
            return data


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        docs_url="/docs",
        redoc_url="/redoc",
    )
    # Always add CORS middleware to allow Chrome extensions and other clients
    # If CORS_ORIGINS is set, use it; otherwise allow all origins (for development)
    cors_origins = settings.cors_origins if settings.cors_origins else ["*"]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health", response_class=JSONResponse, tags=["system"])
    async def health() -> Dict[str, Any]:
        try:
            service = get_model_service(settings)
            feature_count = len(service.feature_names)
        except ModelArtifactNotFound as exc:
            logger.error("Model artifact missing: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Model artifact not found",
            ) from exc
        except RuntimeError as exc:
            logger.warning("Model unavailable: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(exc),
            ) from exc
        return {
            "status": "ok",
            "environment": settings.environment,
            "feature_count": feature_count,
            "model_path": str(service.model_path),
            "model_meta_path": str(service.meta_path),
        }

    @app.post(
        f"{settings.api_prefix}/predict",
        response_model=PredictionResponse,
        tags=["inference"],
    )
    async def predict(
        request: PredictRequest,
        service: ModelService = Depends(get_model_service),
        settings: Settings = Depends(get_settings),
        supabase: SupabaseGateway = Depends(get_supabase_gateway),
    ) -> PredictionResponse:
        channel = None
        features = request.features
        if features is None:
            if supabase.enabled:
                try:
                    channel = await supabase.get_channel(
                        youtube_channel_id=request.channel_id,
                        handle=request.channel_handle,
                    )
                except Exception as exc:  # pragma: no cover - requires Supabase setup
                    logger.warning("Failed fetching Supabase channel: %s", exc)
                if channel and isinstance(channel.get("feature_vector"), dict):
                    features = {
                        key: sanitize_float(value) for key, value in channel["feature_vector"].items()
                    }
            if features is None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Feature payload missing and no Supabase channel available.",
                )
        missing = [name for name in service.feature_names if name not in features]
        if missing:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"missing_features": missing},
            )
        try:
            frame = service.predict_batch([features])
        except ModelArtifactNotFound as exc:
            logger.error("Model artifact missing: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Model artifact not found",
            ) from exc
        except RuntimeError as exc:
            logger.error("Model inference error: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(exc),
            ) from exc
        except KeyError as exc:
            logger.error("Invalid request payload: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Invalid request payload: {exc}",
            ) from exc

        record = frame.iloc[0]
        response = PredictionResponse(
            pred=int(record["pred"]),
            proba=sanitize_float(record["proba"]),
            feature_order=list(service.feature_names),
            features={name: sanitize_float(record[name]) for name in service.feature_names},
            model_path=str(service.model_path),
            model_meta_path=str(service.meta_path),
            model_version=settings.app_version,
        )
        logger.info(
            "Prediction computed",
            extra={
                "channel_handle": request.channel_handle,
                "channel_id": request.channel_id,
                "prediction": response.pred,
                "probability": response.proba,
            },
        )
        if supabase.enabled:
            try:
                # Convert pred (0/1) to is_ai (False/True): 1 = AI, 0 = non-AI
                is_ai = response.pred == 1
                await supabase.log_prediction(
                    PredictionLog(
                        is_ai=is_ai,
                        confidence=response.proba,
                        model_version=settings.app_version,
                        youtube_channel_id=request.channel_id or "",
                        channel_handle=request.channel_handle,
                        context=request.context,
                    )
                )
            except Exception as exc:  # pragma: no cover - requires Supabase setup
                logger.warning("Failed logging Supabase prediction: %s", exc)
        
        # Convert channel record to profile format for response
        profile = None
        if channel:
            profile = {
                **channel.get("channel_metadata", {}),
                "id": channel.get("youtube_channel_id"),
                "channel_name": channel.get("handle"),
            }
        return response.model_copy(update={"profile": profile})

    @app.post(
        f"{settings.api_prefix}/channels/analyze",
        response_model=ChannelAnalyzeResponse,
        tags=["analysis"],
    )
    async def analyze(
        request: ChannelAnalyzeRequest,
        service: ModelService = Depends(get_model_service),
        settings: Settings = Depends(get_settings),
        supabase: SupabaseGateway = Depends(get_supabase_gateway),
    ) -> ChannelAnalyzeResponse:
        try:
            # Check Supabase cache first
            cached_analysis = None
            if supabase.enabled:
                try:
                    # Try handle first, fallback to treating handle as youtube_channel_id
                    cached_analysis = await supabase.get_cached_analysis(handle=request.handle)
                    if not cached_analysis:
                        # If handle lookup failed, try as youtube_channel_id
                        cached_analysis = await supabase.get_cached_analysis(youtube_channel_id=request.handle)
                    if cached_analysis:
                        logger.info("Returning cached analysis for channel: %s", request.handle)
                        # Reconstruct PredictionResponse from cached data
                        cached_pred = cached_analysis["prediction"]
                        prediction = PredictionResponse(
                            pred=int(cached_pred["pred"]),
                            proba=float(cached_pred["proba"]),
                            feature_order=list(service.feature_names),
                            features={name: float(cached_pred["features"].get(name, 0.0)) for name in service.feature_names},
                            model_path=str(service.model_path),
                            model_meta_path=str(service.meta_path),
                            model_version=settings.app_version,
                        ).model_copy(update={"profile": cached_analysis["traits"]})
                        
                        # Even when using cache, log a new prediction entry for tracking
                        # This allows you to see when channels are being accessed/blocked
                        if supabase.enabled:
                            try:
                                is_ai = prediction.pred == 1
                                youtube_channel_id = cached_analysis["traits"].get("id")
                                if youtube_channel_id:
                                    logger.info("Logging cached prediction access for channel: %s (is_ai=%s, confidence=%.3f)", 
                                              youtube_channel_id, is_ai, prediction.proba)
                                    await supabase.log_prediction(
                                        PredictionLog(
                                            is_ai=is_ai,
                                            confidence=prediction.proba,
                                            model_version=settings.app_version,
                                            youtube_channel_id=youtube_channel_id,
                                            channel_handle=cached_analysis["traits"].get("channel_name"),
                                            context={**request.context, "source": "cached"} if request.context else {"source": "cached"},
                                        )
                                    )
                                    logger.info("Successfully logged cached prediction for channel: %s", youtube_channel_id)
                            except Exception as exc:
                                logger.error("Failed logging cached prediction access: %s", exc, exc_info=True)
                        
                        return ChannelAnalyzeResponse(
                            traits=cached_analysis["traits"],
                            features=cached_pred["features"],
                            prediction=prediction,
                            supabase_status="cached",
                            supabase_error=None,
                        )
                except Exception as exc:
                    logger.warning("Failed checking Supabase cache: %s", exc)
                    # Continue with fresh analysis if cache check fails
            
            # No cache found, proceed with YouTube API analysis
            if not settings.youtube_api_key:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="YOUTUBE_API_KEY not configured",
                )
            try:
                analysis = await run_in_threadpool(
                    analyze_channel,
                    request.handle,
                    api_key=settings.youtube_api_key,
                    feature_names=service.feature_names,
                    tz_out=request.tz_out,
                    window_days=request.window_days,
                )
            except ChannelAnalysisError as exc:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=str(exc),
                ) from exc
            traits = analysis.traits
            features = {k: sanitize_float(v) for k, v in analysis.features.items()}

            supabase_status = "skipped"
            supabase_error = None
            if supabase.enabled:
                try:
                    # Sanitize all float values to prevent JSON serialization errors
                    sanitized_traits = sanitize_dict_floats(traits)
                    
                    # Extract youtube_channel_id (the 'id' field from traits is the YouTube channel ID)
                    youtube_channel_id = sanitized_traits.get("id")
                    if not youtube_channel_id:
                        logger.error("Channel ID missing in traits for handle: %s. Traits keys: %s", request.handle, list(sanitized_traits.keys()))
                        raise ValueError(f"Channel ID (youtube_channel_id) is required but missing. This usually means the YouTube API quota is exceeded or the channel data fetch failed for: {request.handle}")
                    
                    # Extract handle (channel_name in traits)
                    handle = sanitized_traits.get("channel_name")
                    
                    # Separate channel metadata from feature vector
                    # Features go into feature_vector, everything else goes into channel_metadata
                    channel_metadata = {k: v for k, v in sanitized_traits.items() 
                                      if k not in ("id", "channel_name", "features") and v is not None}
                    
                    await supabase.upsert_channel(
                        youtube_channel_id=youtube_channel_id,
                        handle=handle,
                        channel_metadata=channel_metadata,
                        feature_vector=features,
                    )
                    supabase_status = "stored"
                except Exception as exc:  # pragma: no cover - Supabase network
                    logger.warning("Failed upserting Supabase channel: %s", exc)
                    supabase_status = "error"
                    supabase_error = str(exc)

            try:
                frame = service.predict_batch([features])
            except ModelArtifactNotFound as exc:
                logger.error("Model artifact missing: %s", exc)
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Model artifact not found",
                ) from exc
            except RuntimeError as exc:
                logger.error("Model inference error: %s", exc)
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=str(exc),
                ) from exc
            except KeyError as exc:
                logger.error("Invalid feature payload: %s", exc)
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"Invalid feature payload: {exc}",
                ) from exc

            record = frame.iloc[0]
            prediction = PredictionResponse(
                pred=int(record["pred"]),
                proba=sanitize_float(record["proba"]),
                feature_order=list(service.feature_names),
                features={name: sanitize_float(record[name]) for name in service.feature_names},
                model_path=str(service.model_path),
                model_meta_path=str(service.meta_path),
                model_version=settings.app_version,
            ).model_copy(update={"profile": traits})

            if supabase.enabled:
                try:
                    # Convert pred (0/1) to is_ai (False/True): 1 = AI, 0 = non-AI
                    is_ai = prediction.pred == 1
                    youtube_channel_id = traits.get("id")
                    if not youtube_channel_id:
                        logger.warning("Cannot log prediction: missing youtube_channel_id")
                    else:
                        logger.info("Logging fresh prediction for channel: %s (is_ai=%s, confidence=%.3f)", 
                                  youtube_channel_id, is_ai, prediction.proba)
                        await supabase.log_prediction(
                            PredictionLog(
                                is_ai=is_ai,
                                confidence=prediction.proba,
                                model_version=settings.app_version,
                                youtube_channel_id=youtube_channel_id,
                                channel_handle=traits.get("channel_name"),
                                context=request.context,
                            )
                        )
                        logger.info("Successfully logged fresh prediction for channel: %s", youtube_channel_id)
                except Exception as exc:  # pragma: no cover - Supabase network
                    logger.error("Failed logging Supabase prediction: %s", exc, exc_info=True)

            return ChannelAnalyzeResponse(
                traits=traits,
                features=prediction.features,
                prediction=prediction,
                supabase_status=supabase_status,
                supabase_error=supabase_error,
            )
        except HTTPException:
            # Re-raise HTTP exceptions (they're already proper error responses)
            raise
        except Exception as exc:
            # Catch any unexpected errors and return 500 with details
            logger.error("Unexpected error in /channels/analyze endpoint: %s", exc, exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Internal server error: {str(exc)[:200]}",
            ) from exc

    @app.get(
        f"{settings.api_prefix}/channels/blocked",
        response_model=BlockedChannelsResponse,
        tags=["analysis"],
    )
    async def list_blocked_channels(
        limit: int = 100,
        min_confidence: float = 0.0,
        supabase: SupabaseGateway = Depends(get_supabase_gateway),
    ) -> BlockedChannelsResponse:
        """
        List all channels that have been flagged as AI/low-effort content.
        
        Returns channels with is_ai=True, ordered by most recent prediction.
        """
        if not supabase.enabled:
            return BlockedChannelsResponse(
                count=0,
                channels=[],
            )
        
        channels = await supabase.list_blocked_channels(
            limit=limit,
            min_confidence=min_confidence,
        )
        
        return BlockedChannelsResponse(
            count=len(channels),
            channels=channels,
        )

    # Stub endpoint for backward compatibility with old extension versions
    # Silently accepts and ignores analytics requests (analytics removed)
    @app.post(f"{settings.api_prefix}/analytics", tags=["legacy"])
    async def analytics_stub() -> Dict[str, Any]:
        """Legacy endpoint - analytics removed, silently accept requests for backward compatibility."""
        return {"ok": True, "message": "Analytics disabled"}

    return app


@lru_cache
def get_app() -> FastAPI:
    return create_app()


app = get_app()

