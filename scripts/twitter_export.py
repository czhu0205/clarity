import pandas as pd
import random
from pathlib import Path
import sys

def format_subs(n):
    if n >= 1000000:
        return f"{n/1000000:.1f}M"
    elif n >= 1000:
        return f"{n/1000:.0f}K"
    return str(n)

def generate_ai_list(df, n=10):
    """Generate a clean list of flagged AI channels."""
    ai_channels = df[df['is_ai'] == True].copy()
    if len(ai_channels) == 0:
        return "No AI channels found."
        
    sample = ai_channels.sample(min(n, len(ai_channels)))
    
    output = "🚩 Flagged AI Channels:\n\n"
    for _, row in sample.iterrows():
        handle = row['handle']
        clean_handle = handle.replace('@', '').lstrip('/')
        subs = format_subs(row['sub_count'])
        output += f"• {clean_handle} ({subs} subs)\n"
        output += f"  youtube.com/@{clean_handle}\n\n"
    return output.strip()

def main():
    repo_root = Path(__file__).resolve().parent.parent
    data_path = repo_root / "lreg models" / "features_df.csv"
    
    if not data_path.exists():
        print(f"Error: Could not find {data_path}")
        sys.exit(1)
        
    df = pd.read_csv(data_path)
    
    ai_list = generate_ai_list(df, n=10)
    
    print("=" * 40)
    print("🤖 AI GENERATED CHANNELS")
    print("=" * 40)
    print(ai_list)
    print("=" * 40)

if __name__ == "__main__":
    main()
