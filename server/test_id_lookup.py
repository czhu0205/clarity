import os
import sys
from pathlib import Path

# Add root to sys.path
sys.path.append(str(Path.cwd()))

from model.yt_data import get_yt_data
from server.config import get_settings

print("Testing get_yt_data with Channel ID...")
key = get_settings().youtube_api_key
if not key:
    print("No API key")
    sys.exit(1)

res = get_yt_data("UCPrWnIyY8iKVPvNg93osLZw", key)
if res:
    print("Success!")
else:
    print("Failed (returned None)")
