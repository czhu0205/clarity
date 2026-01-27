#!/usr/bin/env python3
"""
Batch ingestion script to cache YouTube channels in Supabase.

Reads channels from clarity_data.csv and original_training.csv, fetches their
metadata from YouTube API, computes features, and stores them in Supabase
with genuine labels from the CSV files.
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import logging
import sys
from dataclasses import replace
from pathlib import Path
from typing import Dict, Optional

from model.service import ModelService

from .channel_ingest import ChannelAnalysisError, analyze_channel
from .config import Settings, get_settings
from .db import PredictionLog, SupabaseGateway

logger = logging.getLogger("clarity.batch_ingest")
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)


def load_channels_from_csv(csv_path: Path) -> Dict[str, bool]:
    """
    Load channels and their genuine labels from a CSV file.
    
    Args:
        csv_path: Path to CSV file with 'channelHandle' and 'genuine' columns
        
    Returns:
        Dictionary mapping channel handle to genuine label (True/False)
    """
    channels = {}
    try:
        with open(csv_path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            for row in reader:
                handle = row.get("channelHandle", "").strip()
                genuine_str = row.get("genuine", "").strip().upper()
                
                if not handle:
                    continue
                    
                # Normalize handle (ensure it starts with @)
                if not handle.startswith("@"):
                    handle = f"@{handle}"
                
                # Parse genuine label
                genuine = genuine_str == "TRUE"
                channels[handle] = genuine
                
        logger.info(f"Loaded {len(channels)} channels from {csv_path}")
    except FileNotFoundError:
        logger.error(f"CSV file not found: {csv_path}")
        raise
    except Exception as e:
        logger.error(f"Error reading CSV file {csv_path}: {e}")
        raise
        
    return channels


def merge_channel_labels(
    clarity_data: Dict[str, bool],
    original_training: Dict[str, bool],
) -> Dict[str, bool]:
    """
    Merge channel labels from both CSV files, preferring clarity_data.csv.
    
    Args:
        clarity_data: Channels from clarity_data.csv
        original_training: Channels from original_training.csv
        
    Returns:
        Merged dictionary with all unique channels
    """
    merged = dict(clarity_data)  # Start with clarity_data (preferred)
    
    # Add channels from original_training that aren't in clarity_data
    for handle, genuine in original_training.items():
        if handle not in merged:
            merged[handle] = genuine
    
    logger.info(
        f"Merged channels: {len(clarity_data)} from clarity_data.csv, "
        f"{len(original_training)} from original_training.csv, "
        f"{len(merged)} total unique channels"
    )
    
    return merged


async def process_channel(
    handle: str,
    genuine_label: bool,
    api_key: str,
    supabase: SupabaseGateway,
    model_service: ModelService,
    model_version: str = "v1",
    dry_run: bool = False,
) -> tuple[bool, Optional[str]]:
    """
    Process a single channel: fetch metadata, compute features, store in Supabase.
    
    Args:
        handle: YouTube channel handle (e.g., "@channelname")
        genuine_label: True if genuine, False if slop
        api_key: YouTube API key
        supabase: Supabase gateway instance
        model_service: Model service for feature names
        dry_run: If True, don't actually write to Supabase
        
    Returns:
        Tuple of (success: bool, error_message: Optional[str])
    """
    try:
        logger.info(f"Processing channel: {handle} (genuine={genuine_label})")
        
        # Fetch YouTube metadata and compute features
        analysis = analyze_channel(
            handle,
            api_key=api_key,
            feature_names=model_service.feature_names,
            tz_out="America/New_York",
            window_days=180,
        )
        
        traits = analysis.traits
        features = analysis.features
        
        # Extract channel ID
        channel_id = traits.get("id")
        if not channel_id:
            return False, "Channel ID not found in analysis results"
        
        if dry_run:
            logger.info(f"[DRY RUN] Would store profile for {handle} (ID: {channel_id})")
            logger.info(f"[DRY RUN] Features: {len(features)} features")
            logger.info(f"[DRY RUN] Would log prediction: {1 if genuine_label else 0}")
            return True, None
        
        # Store channel in Supabase
        # Separate channel metadata from feature vector
        channel_metadata = {k: v for k, v in traits.items() 
                          if k not in ("id", "channel_name", "features") and v is not None}
        
        await supabase.upsert_channel(
            youtube_channel_id=channel_id,
            handle=handle,
            channel_metadata=channel_metadata,
            feature_vector=features,
        )
        logger.info(f"Stored channel for {handle} (ID: {channel_id})")
        
        # Store prediction with genuine label
        # genuine_label: True = genuine (non-AI), False = slop (AI)
        # is_ai: True = AI channel, False = non-AI channel
        # So: genuine_label True -> is_ai False, genuine_label False -> is_ai True
        is_ai = not genuine_label
        confidence = 1.0  # Ground truth labels have 100% confidence
        
        prediction_log = PredictionLog(
            is_ai=is_ai,
            confidence=confidence,
            model_version=model_version,
            youtube_channel_id=channel_id,
            channel_handle=handle,
            context={"source": "batch_ingest", "genuine_label": genuine_label},
        )
        
        await supabase.log_prediction(prediction_log)
        logger.info(f"Logged prediction for {handle}: is_ai={is_ai} (confidence: {confidence})")
        
        return True, None
        
    except ChannelAnalysisError as e:
        error_msg = f"Channel analysis failed: {e}"
        logger.error(f"Error processing {handle}: {error_msg}")
        return False, error_msg
    except Exception as e:
        error_msg = f"Unexpected error: {e}"
        logger.error(f"Error processing {handle}: {error_msg}", exc_info=True)
        return False, error_msg


async def batch_ingest(
    clarity_csv: Path,
    original_training_csv: Path,
    api_key: str,
    supabase: SupabaseGateway,
    model_service: ModelService,
    *,
    dry_run: bool = False,
    batch_size: int = 10,
    delay_seconds: float = 1.0,
) -> None:
    """
    Main batch ingestion function.
    
    Args:
        clarity_csv: Path to clarity_data.csv
        original_training_csv: Path to original_training.csv
        api_key: YouTube API key
        supabase: Supabase gateway instance
        model_service: Model service for feature names
        dry_run: If True, don't actually write to Supabase
        batch_size: Number of channels to process concurrently
        delay_seconds: Delay between batches to respect rate limits
    """
    # Load channels from both CSV files
    clarity_channels = load_channels_from_csv(clarity_csv)
    original_channels = load_channels_from_csv(original_training_csv)
    
    # Merge channels (prefer clarity_data labels)
    all_channels = merge_channel_labels(clarity_channels, original_channels)
    
    if not all_channels:
        logger.warning("No channels found in CSV files")
        return
    
    logger.info(f"Starting batch ingestion of {len(all_channels)} channels")
    if dry_run:
        logger.info("DRY RUN MODE: No data will be written to Supabase")
    
    # Process channels in batches
    success_count = 0
    error_count = 0
    errors: list[tuple[str, str]] = []
    
    channel_items = list(all_channels.items())
    
    for i in range(0, len(channel_items), batch_size):
        batch = channel_items[i : i + batch_size]
        logger.info(f"Processing batch {i // batch_size + 1} ({len(batch)} channels)")
        
        # Get model version from settings
        settings = get_settings()
        model_version = settings.app_version
        
        # Process batch concurrently
        tasks = [
            process_channel(
                handle,
                genuine_label,
                api_key,
                supabase,
                model_service,
                model_version=model_version,
                dry_run=dry_run,
            )
            for handle, genuine_label in batch
        ]
        
        results = await asyncio.gather(*tasks, return_exceptions=True)
        
        # Count successes and errors
        for (handle, _), result in zip(batch, results):
            if isinstance(result, Exception):
                error_count += 1
                error_msg = str(result)
                errors.append((handle, error_msg))
                logger.error(f"Exception processing {handle}: {error_msg}")
            else:
                success, error_msg = result
                if success:
                    success_count += 1
                else:
                    error_count += 1
                    if error_msg:
                        errors.append((handle, error_msg))
        
        # Rate limiting delay between batches
        if i + batch_size < len(channel_items):
            logger.info(f"Waiting {delay_seconds}s before next batch...")
            await asyncio.sleep(delay_seconds)
    
    # Summary
    logger.info("=" * 60)
    logger.info("Batch ingestion complete")
    logger.info(f"Successfully processed: {success_count}")
    logger.info(f"Errors: {error_count}")
    
    if errors:
        logger.warning("Channels with errors:")
        for handle, error_msg in errors[:10]:  # Show first 10 errors
            logger.warning(f"  {handle}: {error_msg}")
        if len(errors) > 10:
            logger.warning(f"  ... and {len(errors) - 10} more errors")


def main():
    """CLI entry point."""
    parser = argparse.ArgumentParser(
        description="Batch ingest YouTube channels into Supabase",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    
    parser.add_argument(
        "--clarity-csv",
        type=Path,
        default=Path(__file__).parent.parent / "model" / "Data" / "clarity_data.csv",
        help="Path to clarity_data.csv (default: model/Data/clarity_data.csv)",
    )
    parser.add_argument(
        "--original-training-csv",
        type=Path,
        default=Path(__file__).parent.parent / "model" / "Data" / "original_training.csv",
        help="Path to original_training.csv (default: model/Data/original_training.csv)",
    )
    parser.add_argument(
        "--youtube-api-key",
        type=str,
        help="YouTube API key (or set YOUTUBE_API_KEY env var)",
    )
    parser.add_argument(
        "--supabase-url",
        type=str,
        help="Supabase URL (or set SUPABASE_URL env var)",
    )
    parser.add_argument(
        "--supabase-service-key",
        type=str,
        help="Supabase service role key (or set SUPABASE_SERVICE_ROLE_KEY env var)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Dry run mode: don't write to Supabase",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=10,
        help="Number of channels to process concurrently (default: 10)",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=1.0,
        help="Delay in seconds between batches (default: 1.0)",
    )
    
    args = parser.parse_args()
    
    # Get settings
    settings = get_settings()
    
    # Get YouTube API key
    api_key = args.youtube_api_key or settings.youtube_api_key
    if not api_key:
        logger.error("YouTube API key is required (--youtube-api-key or YOUTUBE_API_KEY)")
        sys.exit(1)
    
    # Get Supabase credentials
    supabase_url = args.supabase_url or settings.supabase_url
    supabase_service_key = args.supabase_service_key or settings.supabase_service_role_key
    
    if not args.dry_run:
        if not supabase_url or not supabase_service_key:
            logger.error(
                "Supabase credentials required (--supabase-url/--supabase-service-key "
                "or SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY env vars)"
            )
            sys.exit(1)
    
    # Initialize Supabase gateway
    if not args.dry_run:
        supabase_settings = replace(
            settings,
            supabase_url=supabase_url,
            supabase_service_role_key=supabase_service_key,
        )
        supabase = SupabaseGateway(supabase_settings)
        
        if not supabase.enabled:
            logger.error("Failed to initialize Supabase gateway")
            sys.exit(1)
    else:
        # Create a dummy gateway for dry run
        supabase = SupabaseGateway(None)
    
    # Initialize model service (for feature names)
    try:
        model_service = ModelService()
        logger.info(f"Loaded model with {len(model_service.feature_names)} features")
    except Exception as e:
        logger.error(f"Failed to load model service: {e}")
        sys.exit(1)
    
    # Validate CSV files exist
    if not args.clarity_csv.exists():
        logger.error(f"CSV file not found: {args.clarity_csv}")
        sys.exit(1)
    if not args.original_training_csv.exists():
        logger.error(f"CSV file not found: {args.original_training_csv}")
        sys.exit(1)
    
    # Run batch ingestion
    try:
        asyncio.run(
            batch_ingest(
                args.clarity_csv,
                args.original_training_csv,
                api_key,
                supabase,
                model_service,
                dry_run=args.dry_run,
                batch_size=args.batch_size,
                delay_seconds=args.delay,
            )
        )
    except KeyboardInterrupt:
        logger.info("Interrupted by user")
        sys.exit(1)
    except Exception as e:
        logger.error(f"Fatal error: {e}", exc_info=True)
        sys.exit(1)


if __name__ == "__main__":
    main()

