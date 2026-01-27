import os
import sys
from pathlib import Path
from dotenv import load_dotenv
from supabase import create_client

env_file = Path("server/.env")
if env_file.exists():
    load_dotenv(env_file)

url = os.environ.get("SUPABASE_URL")
key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
predictions_table = os.environ.get("SUPABASE_PREDICTIONS_TABLE", "channel_predictions")

if not url or not key:
    print("Missing credentials")
    sys.exit(1)

client = create_client(url, key)

print(f"Checking recent predictions in {predictions_table}...")
response = client.table(predictions_table).select("*").order("created_at", desc=True).limit(10).execute()

if not response.data:
    print("No predictions found.")
else:
    for p in response.data:
        print(f"Time: {p['created_at']}, Channel: {p.get('channel_id')}, AI: {p.get('is_ai')}, Conf: {p.get('confidence')}")
