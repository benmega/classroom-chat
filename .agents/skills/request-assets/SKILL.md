---
name: request-assets
description: Review project structure and existing files to generate or extend a comprehensive UI/UX asset wishlist in CSV format.
---

# Request Assets Workflow

This workflow automates the process of analyzing a project's theme and current resources, identifying missing visual/audio assets, and generating a detailed wishlist with AI generation prompts.

1.  **Discovery Phase**:
    -   Use `list_dir` to explore the project structure, paying close attention to frontend directories like `src/assets`, `public/images`, `public/static`, and `public/static/sounds` (all under `frontend/`).
    -   Identify the core theme, target audience, and primary features of the application based on existing files and code (e.g., real-time chat, education, e-commerce).
    -   Identify what types of assets are currently present (e.g., basic logos, placeholders) and what is missing.

2.  **Asset Gap Analysis**:
    -   Determine what assets would elevate the user experience. Consider these categories:
        -   **Branding & Identity**: Logos (light/dark), background patterns, loading animations.
        -   **Avatars & Profiles**: Default placeholder profile pictures, role badges (admin, user, teacher).
        -   **Empty States & Errors**: Illustrations for "No Data", "404 Not Found", "Offline", "No Search Results".
        -   **Audio Assets**: Subtle notification pops, alert chimes, success sounds.
        -   **Chat/Communication**: Custom reaction emotes, attachment icons.
        -   **Onboarding**: Feature highlight graphics, tutorial carousels.

3.  **Wishlist Generation / Extension**:
    -   Update the existing wishlist, `assets-src/asset_wishlist.csv`; do not start a second one.
    -   Append new rows under its headers: `name,category,target_path,status,aspect_ratio,prompt,notes`

4.  **Data Guidelines**:
    -   **target_path**: Where the file *should* go in the codebase (e.g., `frontend/static/images/project_templates/practical_programming.png`).
    -   **prompt**: Write a highly detailed, descriptive prompt suitable for modern AI image/audio generators, including what to avoid (e.g., "NO text").
    -   **notes**: Anything else needed to make or use the file (size, format, where else to find one).

5.  **Reporting**:
    -   Inform the user once `assets-src/asset_wishlist.csv` has been updated.
    -   Highlight a few of the most important (High priority) missing assets.
