import random

HOOK_TEMPLATES = [
    {
        "type": "data_driven",
        "text": "I manually labeled {total_labeled:,} YouTube channels.\n\n{ai_percent:.1f}% of them are AI content farms designed to hijack your attention.\n\nHere are {n} to avoid today:"
    },
    {
        "type": "problem_driven",
        "text": "YouTube is being flooded with AI-generated 'slop' channels.\n\nLow quality, high volume, and zero soul. I'm building a database to help you filter them out.\n\nLatest flags:"
    },
    {
        "type": "benefit_driven",
        "text": "Save your YouTube algorithm from the AI slop invasion.\n\nI just updated the Clarity database with {new_count} more flagged channels. \n\nAvoid these {n}:"
    },
    {
        "type": "mystery_driven",
        "text": "Ever wonder why your YouTube recommendations feel... off?\n\nIt's likely the 🤖 AI 'content farms' taking over. \n\nDaily blacklist update:"
    },
    {
        "type": "visual_hook",
        "text": "The thumbnails tell the story. 🚩\n\nI spotted this AI content farm in the wild today. Notice the pattern? High volume, low quality, and clearly AI-generated.\n\nAdding them to the Clarity database:"
    },
    {
        "type": "aggressive_problem",
        "text": "I just manually labeled {total_labeled:,} YouTube channels.\n\nThe result? A disgusting amount of AI 'slop' is rotting our algorithms.\n\nWhile I finish training the ML model to block them automatically, here are {n} you should blacklist immediately: 🚩"
    },
    {
        "type": "technical_insider",
        "text": "I’ve spent weeks auditing {total_labeled:,} YouTube channels to find the AI content farms.\n\nMy findings are disturbing. These farms are hijacking your attention with low-quality junk. 🤖\n\nI’m building a model to stop them. For now, avoid these {n}:"
    }
]

CTA_TEMPLATES = [
    "I'm building Clarity to automate the 'slop' removal process.\n\nFollow me for the link when I drop the first 100 beta spots. 🛡️",
    "Tired of your algorithm being hijacked? \n\nI'm opening 100 beta spots soon. Follow + join the waitlist here: [LINK]\n\n#Clarity #YouTubeSlop",
    "The model is being trained. The blacklist is growing.\n\nFollow and sign up for early access so you don't miss the drop: [LINK]",
    "I'm currently labeling 500+ channels a week to get this model ready.\n\nWant early access? Follow and grab a spot here: [LINK]"
]

ENGAGEMENT_TEMPLATES = [
    "What's one channel you've seen recently that felt like pure AI slop? \n\nDrop the handle below and I'll audit them for the database. 👇",
    "Help me keep the database accurate. Found a false positive or a new farm? Let me know.\n\nCommunity-driven labeling is the fastest way to win the 🤖 war.",
    "Should I open source the full blacklist.txt for other developers to use? \n\nVote below or let me know what format you'd want. 🛡️"
]

PROOF_OF_WORK_TEMPLATES = [
    "Technical side: I'm currently training a Logistic Regression model on this dataset.\n\nIt's achieving {ai_percent:.1f}% accuracy on identifying 'slop' features like engagement-to-sub ratios. \n\nScaling this human-labeled data is the secret sauce. 🛠️",
    "The 'Slop Invasion' is real. My dataset shows that {ai_percent:.1f}% of randomly sampled 'suggested' channels are now AI-driven.\n\nIt's not just you—the algorithm is being targeted. 📉"
]

def get_random_hook(stats):
    template = random.choice(HOOK_TEMPLATES)
    return template["text"].format(**stats)

def get_random_cta(stats):
    template = random.choice(CTA_TEMPLATES)
    return template.format(**stats)

def get_random_engagement(stats):
    template = random.choice(ENGAGEMENT_TEMPLATES)
    return template.format(**stats)

def get_random_pow(stats):
    template = random.choice(PROOF_OF_WORK_TEMPLATES)
    return template.format(**stats)
