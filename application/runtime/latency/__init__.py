"""How long each step of a chat turn takes: marks in the chat log and their statistics.

:mod:`~application.runtime.latency.probe` collects the marks and logs one structured record per
finished measurement; :mod:`~application.runtime.latency.stats` reads those logs back and prints
P50 and P95::

    python -m application.runtime.latency.stats "logs/chat/*.jsonl"
"""
