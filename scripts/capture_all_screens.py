# Needs Python Playwright: pip install -r backend/requirements-tools.txt && playwright install chromium
import asyncio
import os
import re
import sys

from playwright.async_api import async_playwright

OUTPUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "docs", "screenshots"))
MOBILE_OUTPUT_DIR = os.path.join(OUTPUT_DIR, "mobile")

async def capture(page, url, path, failed, open_first=None):
    """Save one screenshot, after open_first(page) has opened what it is of.

    A failure is added to failed instead of raised, so that the other captures still run.
    """
    name = os.path.basename(path)
    try:
        await page.goto(url, wait_until="networkidle")
        await page.wait_for_timeout(1500)
        if open_first:
            await open_first(page)
            await page.wait_for_timeout(1000)
        await page.screenshot(path=path)
        print(f"  Captured -> {name}")
    except Exception as e:
        failed.append(name)
        print(f"  Failed {name}: {e}")

def click_button(name):
    async def click(page):
        await page.get_by_role("button", name=name).first.click()
    return click

async def open_adjust_ducks(page):
    await page.get_by_test_id("kebab-trigger").first.click()
    await page.get_by_role("button", name="Adjust Ducks").click()

async def capture_screenshots():
    """Capture every screen and return the names of the screenshots that failed."""
    failed = []
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    os.makedirs(MOBILE_OUTPUT_DIR, exist_ok=True)
    print(f"Saving desktop screenshots to: {OUTPUT_DIR}")
    print(f"Saving mobile screenshots to: {MOBILE_OUTPUT_DIR}")

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)

        # ==========================================
        # 1. DESKTOP SCREENS & MODALS (1440x900)
        # ==========================================
        print("\n--- Capturing Admin Desktop Screens & Modals ---")
        admin_context = await browser.new_context(viewport={"width": 1440, "height": 900})
        admin_page = await admin_context.new_page()

        await admin_page.goto("http://localhost:8000/dev-login?role=admin")
        await admin_page.wait_for_timeout(1000)

        admin_routes = [
            ("http://localhost:5173/admin/dashboard", "admin_dashboard.png"),
            ("http://localhost:5173/admin/to-review", "admin_to_review.png"),
            ("http://localhost:5173/admin/assign-project", "admin_assign_project.png"),
            ("http://localhost:5173/admin/users", "admin_users.png"),
            ("http://localhost:5173/admin/classes", "admin_classes.png"),
            ("http://localhost:5173/admin/advanced", "admin_advanced.png"),
            ("http://localhost:5173/admin/transactions", "admin_duck_transactions.png"),
            ("http://localhost:5173/admin/student-activity", "admin_student_activity.png"),
            ("http://localhost:5173/admin/advanced-crud", "admin_crud.png"),
        ]

        for url, filename in admin_routes:
            await capture(admin_page, url, os.path.join(OUTPUT_DIR, filename), failed)

        # --- ADMIN MODALS ---
        print("\n--- Capturing Admin Modals ---")
        for url, filename, open_first in [
            ("http://localhost:5173/admin/users", "modal_create_user.png", click_button(re.compile(r"^\s*Add (Student|Parent|User)$"))),
            ("http://localhost:5173/admin/users?role=student", "modal_adjust_ducks.png", open_adjust_ducks),
            ("http://localhost:5173/admin/classes", "modal_create_class.png", click_button("Add new classroom")),
        ]:
            await capture(admin_page, url, os.path.join(OUTPUT_DIR, filename), failed, open_first)

        await admin_context.close()

        # --- STUDENT DESKTOP SCREENS & MODALS ---
        print("\n--- Capturing Student Desktop Screens & Modals ---")
        student_context = await browser.new_context(viewport={"width": 1440, "height": 900})
        student_page = await student_context.new_page()

        await student_page.goto("http://localhost:8000/dev-login?role=student")
        await student_page.wait_for_timeout(1000)

        student_routes = [
            ("http://localhost:5173/chat", "student_chat.png"),
            ("http://localhost:5173/profile", "student_profile.png"),
            ("http://localhost:5173/course-progress/intro-to-python", "student_course_progress.png"),
            ("http://localhost:5173/course-progress/intro-to-python/breakdown", "student_course_breakdown.png"),
            ("http://localhost:5173/achievements", "student_achievements.png"),
            ("http://localhost:5173/bit-shift", "student_bit_shift.png"),
            ("http://localhost:5173/shop", "student_shop.png"),
            ("http://localhost:5173/settings", "student_settings.png"),
            ("http://localhost:5173/project/new", "student_create_project.png"),
        ]

        for url, filename in student_routes:
            await capture(student_page, url, os.path.join(OUTPUT_DIR, filename), failed)

        await student_context.close()

        # --- PARENT & PUBLIC DESKTOP SCREENS ---
        print("\n--- Capturing Parent & Public Desktop Screens ---")
        parent_context = await browser.new_context(viewport={"width": 1440, "height": 900})
        parent_page = await parent_context.new_page()

        await parent_page.goto("http://localhost:8000/dev-login?role=parent")
        await parent_page.wait_for_timeout(1000)

        for url, filename in [("http://localhost:5173/parent/dashboard", "parent_dashboard.png"), ("http://localhost:5173/parent/connect", "parent_connect_child.png")]:
            await capture(parent_page, url, os.path.join(OUTPUT_DIR, filename), failed)

        await parent_context.close()

        guest_context = await browser.new_context(viewport={"width": 1440, "height": 900})
        guest_page = await guest_context.new_page()

        for url, filename in [("http://localhost:5173/", "public_landing.png"), ("http://localhost:5173/login", "public_login.png"), ("http://localhost:5173/signup", "public_signup.png"), ("http://localhost:5173/forgot-password", "public_forgot_password.png")]:
            await capture(guest_page, url, os.path.join(OUTPUT_DIR, filename), failed)

        await guest_context.close()

        # ==========================================
        # 2. MOBILE VIEWPORT SCREENS (390x844)
        # ==========================================
        print("\n--- Capturing Mobile Viewport Screens (390x844) ---")
        mobile_context = await browser.new_context(
            viewport={"width": 390, "height": 844},
            is_mobile=True,
            user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1"
        )
        mobile_page = await mobile_context.new_page()

        # Mobile Public Pages
        for url, filename in [
            ("http://localhost:5173/", "mobile_landing.png"),
            ("http://localhost:5173/login", "mobile_login.png"),
            ("http://localhost:5173/signup", "mobile_signup.png"),
            ("http://localhost:5173/forgot-password", "mobile_forgot_password.png"),
        ]:
            await capture(mobile_page, url, os.path.join(MOBILE_OUTPUT_DIR, filename), failed)

        # Mobile Student Pages & Sidebar Drawer
        print("\nAuthenticating Mobile Student...")
        await mobile_page.goto("http://localhost:8000/dev-login?role=student")
        await mobile_page.wait_for_timeout(1000)

        mobile_student_routes = [
            ("http://localhost:5173/chat", "mobile_chat.png"),
            ("http://localhost:5173/profile", "mobile_profile.png"),
            ("http://localhost:5173/course-progress/intro-to-python", "mobile_course_progress.png"),
            ("http://localhost:5173/course-progress/intro-to-python/breakdown", "mobile_course_breakdown.png"),
            ("http://localhost:5173/achievements", "mobile_achievements.png"),
            ("http://localhost:5173/bit-shift", "mobile_bit_shift.png"),
            ("http://localhost:5173/shop", "mobile_shop.png"),
            ("http://localhost:5173/settings", "mobile_settings.png"),
            ("http://localhost:5173/project/new", "mobile_create_project.png"),
        ]

        for url, filename in mobile_student_routes:
            await capture(mobile_page, url, os.path.join(MOBILE_OUTPUT_DIR, filename), failed)

        # Mobile Sidebar Drawer Capture
        await capture(mobile_page, "http://localhost:5173/chat", os.path.join(OUTPUT_DIR, "drawer_mobile_sidebar.png"), failed, click_button("Toggle Sidebar"))

        # Mobile Admin Pages
        print("\nAuthenticating Mobile Admin...")
        await mobile_page.goto("http://localhost:8000/dev-login?role=admin")
        await mobile_page.wait_for_timeout(1000)

        mobile_admin_routes = [
            ("http://localhost:5173/admin/dashboard", "mobile_admin_dashboard.png"),
            ("http://localhost:5173/admin/to-review", "mobile_admin_to_review.png"),
            ("http://localhost:5173/admin/users", "mobile_admin_users.png"),
            ("http://localhost:5173/admin/classes", "mobile_admin_classes.png"),
        ]

        for url, filename in mobile_admin_routes:
            await capture(mobile_page, url, os.path.join(MOBILE_OUTPUT_DIR, filename), failed)

        await mobile_context.close()
        await browser.close()
    return failed

def main():
    failed = asyncio.run(capture_screenshots())
    if failed:
        print(f"\n{len(failed)} screenshot(s) failed: {', '.join(failed)}")
        return 1
    print("\nAll Desktop, Mobile, and Modal screenshots captured successfully!")
    return 0

if __name__ == "__main__":
    sys.exit(main())
