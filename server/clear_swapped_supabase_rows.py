#!/usr/bin/env python3
"""
Script to delete erroneous Supabase rows with swapped channel_id/channel_handle.

This script identifies and deletes rows from the channel_profiles and inference_events
tables where channel_id and channel_handle appear to be swapped (e.g., channel_id 
contains a handle like '@username' or channel_handle contains an ID like 'UCxxxxx').

After running this script, those channels will be re-analyzed with the correct 
column mapping on their next API request.

Usage:
    python clear_swapped_supabase_rows.py
"""

import os
from typing import List, Dict, Any
from supabase import create_client, Client

# Load environment variables
from dotenv import load_dotenv
load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
    raise ValueError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env")

# Initialize Supabase client
supabase: Client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)


def is_swapped_row(row: Dict[str, Any]) -> bool:
    """
    Check if a row has swapped channel_id and channel_handle.
    
    Returns True if:
    - channel_id starts with '@' (looks like a handle)
    - channel_handle starts with 'UC' (looks like a YouTube channel ID)
    """
    channel_id = row.get("channel_id") or ""
    channel_handle = row.get("channel_handle") or ""
    
    # Check if channel_id looks like a handle
    if isinstance(channel_id, str) and channel_id.startswith("@"):
        return True
    
    # Check if channel_handle looks like an ID
    if isinstance(channel_handle, str) and channel_handle.startswith("UC"):
        return True
    
    return False


def delete_swapped_profiles() -> int:
    """Delete swapped rows from channel_profiles table."""
    print("Fetching channel_profiles...")
    
    # Fetch all profiles
    response = supabase.table("channel_profiles").select("*").execute()
    profiles = response.data
    
    print(f"Found {len(profiles)} total profiles")
    
    # Identify swapped rows
    swapped_ids = []
    for profile in profiles:
        if is_swapped_row(profile):
            # Store the actual channel ID (which might be in channel_handle due to swap)
            swapped_ids.append(profile["id"])  # Supabase auto-generated ID
            print(f"  Swapped: channel_id={profile.get('channel_id')}, channel_handle={profile.get('channel_handle')}")
    
    print(f"\nFound {len(swapped_ids)} swapped profiles to delete")
    
    if not swapped_ids:
        return 0
    
    # Confirm deletion
    confirm = input(f"Delete {len(swapped_ids)} swapped profile rows? (yes/no): ")
    if confirm.lower() != "yes":
        print("Deletion cancelled")
        return 0
    
    # Delete swapped rows
    deleted_count = 0
    for row_id in swapped_ids:
        try:
            supabase.table("channel_profiles").delete().eq("id", row_id).execute()
            deleted_count += 1
        except Exception as e:
            print(f"Error deleting profile {row_id}: {e}")
    
    print(f"Deleted {deleted_count} swapped profiles")
    return deleted_count


def delete_swapped_inferences() -> int:
    """Delete swapped rows from inference_events table."""
    print("\nFetching inference_events...")
    
    # Fetch all inference events
    response = supabase.table("inference_events").select("*").execute()
    events = response.data
    
    print(f"Found {len(events)} total inference events")
    
    # Identify swapped rows
    swapped_ids = []
    for event in events:
        if is_swapped_row(event):
            swapped_ids.append(event["id"])  # Supabase auto-generated ID
            print(f"  Swapped: channel_id={event.get('channel_id')}, channel_handle={event.get('channel_handle')}")
    
    print(f"\nFound {len(swapped_ids)} swapped inference events to delete")
    
    if not swapped_ids:
        return 0
    
    # Confirm deletion
    confirm = input(f"Delete {len(swapped_ids)} swapped inference event rows? (yes/no): ")
    if confirm.lower() != "yes":
        print("Deletion cancelled")
        return 0
    
    # Delete swapped rows
    deleted_count = 0
    for row_id in swapped_ids:
        try:
            supabase.table("inference_events").delete().eq("id", row_id).execute()
            deleted_count += 1
        except Exception as e:
            print(f"Error deleting inference event {row_id}: {e}")
    
    print(f"Deleted {deleted_count} swapped inference events")
    return deleted_count


def main():
    """Main execution function."""
    print("=" * 60)
    print("Supabase Swapped Rows Cleanup Script")
    print("=" * 60)
    print()
    
    try:
        # Delete swapped profiles
        profiles_deleted = delete_swapped_profiles()
        
        # Delete swapped inference events
        events_deleted = delete_swapped_inferences()
        
        print("\n" + "=" * 60)
        print("Summary:")
        print(f"  - Deleted {profiles_deleted} swapped profile rows")
        print(f"  - Deleted {events_deleted} swapped inference event rows")
        print(f"  - Total: {profiles_deleted + events_deleted} rows deleted")
        print("=" * 60)
        print("\nThese channels will be re-analyzed correctly on their next API request.")
        
    except Exception as e:
        print(f"\nError: {e}")
        import traceback
        traceback.print_exc()
        return 1
    
    return 0


if __name__ == "__main__":
    exit(main())
