import pandas as pd
from pathlib import Path
import sys

def export_blacklist(df, output_path):
    ai_handles = df[df['is_ai'] == True]['handle'].tolist()
    
    # Sort handles for better organization
    ai_handles.sort()
    
    with open(output_path, 'w') as f:
        for handle in ai_handles:
            f.write(f"{handle}\n")
            
    return len(ai_handles)

def main():
    repo_root = Path(__file__).resolve().parent.parent
    data_path = repo_root / "lreg models" / "features_df.csv"
    output_path = repo_root / "blacklist.txt"
    
    if not data_path.exists():
        print(f"Error: Could not find {data_path}")
        sys.exit(1)
        
    df = pd.read_csv(data_path)
    count = export_blacklist(df, output_path)
    
    print(f"✅ Successfully exported {count} AI-labeled handles to {output_path}")

if __name__ == "__main__":
    main()
