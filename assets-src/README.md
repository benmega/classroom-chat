# assets-src

Full-resolution source images. The app does not serve this folder; each file has a smaller served copy.

| Source | Served copy | Used by |
|-|-|-|
| `achievement_badges/*.png` (mostly 512x512) | `frontend/static/images/achievement_badges/`, at most 256px (twice the 128px sprite cell) | sprite sheet and per-badge image URLs |
| `courses/course-default.png` (2880x2357) | `frontend/public/images/courses/course-default.webp`, 800px wide, quality 80 | `frontend/src/constants/courseImages.js`, for courses with no art of their own |
| `images/ozaria.png` (1200x675) | `frontend/public/images/ozaria.webp`, quality 82 | `frontend/src/pages/General/LandingSlideshow.jsx` |

To change an image, edit the source here and re-export the served copy over the old one, same file name.

`backend/tools/make_sprite_sheet.py` builds the badge sprite from the served folder, not from here, because outside production admin badge uploads are written only there. An admin upload rebuilds the sprite; after changing a badge file by hand, run the script.

`asset_wishlist.csv` tracks artwork, both produced and still needed (prompt, target path, status).
