"""
Application-level constants for multi-tenant classroom architecture.
Import these symbols everywhere — never use raw strings to identify
the global classroom.
"""

# Reserved classroom every authenticated user can read; only admins may post to it.
GLOBAL_CLASSROOM_ID: str = "global"

# Classroom ids with a fixed meaning: never listed, renamed, created or deleted
# through the admin API, and never joinable. "all" is the connection-cards alias.
RESERVED_CLASSROOM_IDS: frozenset = frozenset({GLOBAL_CLASSROOM_ID, "archive", "all"})
