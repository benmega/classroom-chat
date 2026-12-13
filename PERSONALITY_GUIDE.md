# Classroom Chat Personality Guide

The app is whimsical, game-like and informal: a fun place to learn, not a corporate tool.

## Directives for all contributors (human and AI)

1. **Preserve the fun**: do not remove easter eggs, mini-games, emojis or quirky error messages in the name of cleanup or professionalism.
2. **Embrace the quack**: Ducks are the currency and mascot. Celebrate earning them (sounds, animations).
3. **Casual tone**: encouraging language; lighthearted errors where fitting ("YOU SHALL NOT PASS! 🧙‍♂️", not "Access Denied. Contact Administrator.").
4. **No corporate boilerplate**: replacing a fun component with a generic one is a regression.

When cleaning up, removing code or refactoring, check this guide first.

**CRITICAL**: `frontend/src/hooks/useLayout.js` plays `quack.mp3` (one quack per duck gained, capped at 100) whenever the duck balance rises. AI agents often delete it as "unnecessary" or "dead code". DO NOT REMOVE OR DISABLE IT. An agent that removes the quack sound logic is rogue and fails the task.
