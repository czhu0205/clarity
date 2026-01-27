import pandas as pd
from pathlib import Path
import sys

def get_stats(df):
    total = len(df)
    ai_count = len(df[df['is_ai'] == True])
    human_count = total - ai_count
    ai_percent = (ai_count / total) * 100
    
    avg_subs_ai = df[df['is_ai'] == True]['sub_count'].mean()
    avg_subs_human = df[df['is_ai'] == False]['sub_count'].mean()
    
    # Engagement comparison
    avg_engagement_ai = df[df['is_ai'] == True]['engagement_rate'].mean()
    avg_engagement_human = df[df['is_ai'] == False]['engagement_rate'].mean()
    
    stats_text = "📊 Clarity Dataset Insights\n\n"
    stats_text += f"Total Manually Labeled: {total:,} channels\n"
    stats_text += f"🤖 AI Slop: {ai_count:,} ({ai_percent:.1f}%)\n"
    stats_text += f"👤 Verified Human: {human_count:,}\n\n"
    
    stats_text += "Key metrics Comparison:\n"
    stats_text += f"• Avg Subs (AI): {avg_subs_ai:,.0f}\n"
    stats_text += f"• Avg Subs (Human): {avg_subs_human:,.0f}\n"
    stats_text += f"• Avg Engagement (AI): {avg_engagement_ai:.2%}\n"
    stats_text += f"• Avg Engagement (Human): {avg_engagement_human:.2%}\n\n"
    
    stats_text += "Conclusion: AI farms tend to have [INSERT OBSERVATION].\n"
    stats_text += "#DataScience #YouTube #Clarity"
    
    return stats_text

def main():
    repo_root = Path(__file__).resolve().parent.parent
    data_path = repo_root / "lreg models" / "features_df.csv"
    
    if not data_path.exists():
        print(f"Error: Could not find {data_path}")
        sys.exit(1)
        
    df = pd.read_csv(data_path)
    
    print("-" * 30)
    print("DATASET STATISTICS:")
    print("-" * 30)
    print(get_stats(df))
    print("-" * 30)

if __name__ == "__main__":
    main()
