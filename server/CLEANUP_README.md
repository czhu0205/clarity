# Cleaning Up Swapped Supabase Data

## Quick Start

```bash
cd /Users/sfw/Desktop/MY\ GITHUB/clarity/server
python3 clear_swapped_supabase_rows.py
```

The script will:
1. **Scan** both `channel_profiles` and `inference_events` tables
2. **Identify** rows where:
   - `channel_id` starts with `@` (handle in wrong column)
   - `channel_handle` starts with `UC` (ID in wrong column)
3. **Show** what it found and ask for confirmation
4. **Delete** the swapped rows after you confirm with `yes`

## What Happens After Deletion

Once the swapped rows are deleted:
- ✅ **New API requests** will analyze those channels fresh
- ✅ **Correct data** will be stored with proper column mapping
- ✅ **Extension** will get accurate channel info from Supabase cache

## Example Output

```
============================================================
Supabase Swapped Rows Cleanup Script
============================================================

Fetching channel_profiles...
Found 125 total profiles
  Swapped: channel_id=@Takxi_kun, channel_handle=UCTcdyN923jOcG24STaVmZIQ
  Swapped: channel_id=@munsonreacts, channel_handle=UCcqT_K6AoPDnTXzdx6w-ItA
  Swapped: channel_id=@1nonly, channel_handle=UCWVeVxWjE0ESAs5vMsy1Zw

Found 3 swapped profiles to delete
Delete 3 swapped profile rows? (yes/no): yes
Deleted 3 swapped profiles

Fetching inference_events...
Found 450 total inference events
  Swapped: channel_id=@Takxi_kun, channel_handle=UCTcdyN923jOcG24STaVmZIQ

Found 1 swapped inference events to delete
Delete 1 swapped inference event rows? (yes/no): yes
Deleted 1 swapped inference events

============================================================
Summary:
  - Deleted 3 swapped profile rows
  - Deleted 1 swapped inference event rows
  - Total: 4 rows deleted
============================================================

These channels will be re-analyzed correctly on their next API request.
```

## Safety Features

- ✅ **Dry-run preview**: Shows what it will delete before doing anything
- ✅ **Confirmation required**: You must type `yes` to proceed
- ✅ **Error handling**: Continues even if individual deletions fail
- ✅ **Detailed logging**: Shows exactly which rows are affected

## Prerequisites

The script uses your existing `.env` file with:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

No additional setup required!
