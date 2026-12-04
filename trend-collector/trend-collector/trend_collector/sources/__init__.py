"""Danh sách nguồn thu thập, rẻ và dễ trước."""

from . import exploding_topics, google_trends, nextbig, reddit, rss_news, youtube

COLLECTORS = [
    google_trends.collect,
    nextbig.collect,
    exploding_topics.collect,
    reddit.collect,
    rss_news.collect,
    youtube.collect,
]
