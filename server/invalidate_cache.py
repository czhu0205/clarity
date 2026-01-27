"""
Cache Invalidation Script for Clarity Supabase.

Clears cached feature vectors and prediction history after model changes.
This ensures fresh analysis is performed on next request.

Usage:
    python server/invalidate_cache.py [--dry-run]
"""

import argparse
import os
import sys
import time
from pathlib import Path

# Load environment from .env if present
try:
    from dotenv import load_dotenv
    env_file = Path(__file__).parent / ".env"
    if env_file.exists():
        load_dotenv(env_file)
except ImportError:
    pass

try:
    from supabase import create_client
except ImportError:
    print("ERROR: supabase-py not installed. Run: pip install supabase")
    sys.exit(1)


def main():
    parser = argparse.ArgumentParser(description="Invalidate Clarity Supabase cache")
    parser.add_argument("--dry-run", action="store_true", help="Show what would be done without making changes")
    parser.add_argument("--yes", action="store_true", help="Skip confirmation prompt")
    args = parser.parse_args()

    # Get Supabase credentials
    url = os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    
    if not url or not key:
        print("ERROR: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set")
        sys.exit(1)
    
    print(f"Connecting to Supabase: {url[:30]}...")
    client = create_client(url, key)
    
    channels_table = os.environ.get("SUPABASE_CHANNELS_TABLE", "channels")
    predictions_table = os.environ.get("SUPABASE_PREDICTIONS_TABLE", "channel_predictions")
    
    print(f"Scanning tables: {channels_table}, {predictions_table}")
    
    # Process in batches
    batch_size = 1000
    offset = 0
    total_processed = 0
    
    all_channels = []
    
    print("Fetching channel list...")
    while True:
        # Fetch ID and handle
        response = client.table(channels_table).select("id, handle").range(offset, offset + batch_size - 1).execute()
        batch = response.data
        if not batch:
            break
            
        all_channels.extend(batch)
        offset += len(batch)
        sys.stdout.write(f"\rFound {len(all_channels)} channels...")
        sys.stdout.flush()
        
        if len(batch) < batch_size:
            break
            
    print(f"\nTotal channels found: {len(all_channels)}")
    
    if not all_channels:
        print("No channels found.")
        return

    if args.dry_run:
        print(f"[DRY RUN] Would clear feature vectors and predictions for {len(all_channels)} channels.")
        return

    if not args.yes:
        confirm = input(f"\nProceed to invalidate cache for {len(all_channels)} channels? [y/N]: ")
        if confirm.lower() != 'y':
            print("Aborted.")
            return

    print("\nStarting invalidation...")
    
    # We'll do this in smaller chunks to avoid timeouts/rate limits
    chunk_size = 50
    
    for i in range(0, len(all_channels), chunk_size):
        chunk = all_channels[i:i + chunk_size]
        chunk_ids = [c['id'] for c in chunk]
        
        # 1. Clear feature vectors for this chunk
        # Note: We can't easily doing a bulk update with different values, but setting all to {} is easy if logic allows
        # But supabase-py bulk update is tricky. Iterating is safer usually, but slow.
        # Actually, we can use 'in' filter for delete.
        
        try:
            # 2. Delete predictions for these channels
            client.table(predictions_table).delete().in_("channel_id", chunk_ids).execute()
            
            # 1. Clear feature vectors (feature_vector = {})
            # We have to update each one? Or can we update multiple?
            # client.table(channels_table).update({"feature_vector": {}}).in_("id", chunk_ids).execute()
            # This should work to set them all to empty dict
            client.table(channels_table).update({"feature_vector": {}}).in_("id", chunk_ids).execute()
            
            total_processed += len(chunk)
            sys.stdout.write(f"\rProcessed {total_processed}/{len(all_channels)}...")
            sys.stdout.flush()
            
        except Exception as e:
            print(f"\nError processing chunk starting at {i}: {e}")
            # Continue to next chunk
            
    print(f"\n✅ Cache invalidation complete for {total_processed} channels.")

if __name__ == "__main__":
    main()
