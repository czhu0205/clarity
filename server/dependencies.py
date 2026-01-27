from __future__ import annotations

from dataclasses import replace
from functools import lru_cache
from pathlib import Path

from fastapi import Depends

from model.service import ModelService

from .config import Settings, get_settings
from .db import SupabaseGateway


@lru_cache
def _model_service(model_path: str, meta_path: str) -> ModelService:
    return ModelService(model_path=Path(model_path), meta_path=Path(meta_path))


def get_model_service(settings: Settings = Depends(get_settings)) -> ModelService:
    return _model_service(str(settings.model_path), str(settings.model_meta_path))


@lru_cache
def _supabase_gateway(
    url: str | None,
    service_key: str | None,
    anon_key: str | None,
    predictions_table: str,
    channels_table: str,
    feedback_table: str,
) -> SupabaseGateway:
    base = get_settings()
    settings = replace(
        base,
        supabase_url=url,
        supabase_service_role_key=service_key,
        supabase_anon_key=anon_key,
        supabase_predictions_table=predictions_table,
        supabase_channels_table=channels_table,
        supabase_feedback_table=feedback_table,
    )
    return SupabaseGateway(settings)


def get_supabase_gateway(settings: Settings = Depends(get_settings)) -> SupabaseGateway:
    return _supabase_gateway(
        settings.supabase_url,
        settings.supabase_service_role_key,
        settings.supabase_anon_key,
        settings.supabase_predictions_table,
        settings.supabase_channels_table,
        settings.supabase_feedback_table,
    )

