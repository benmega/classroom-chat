import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import DesktopNavRail from './DesktopNavRail';

const auth = vi.hoisted(() => ({ activityUnreadCount: 0 }));
vi.mock('../../store/useAuthStore', () => ({
    default: () => ({ unreadCount: 0, activityUnreadCount: auth.activityUnreadCount }),
}));

const renderRail = (user, pathname = '/chat') =>
    render(
        <MemoryRouter>
            <DesktopNavRail user={user} location={{ pathname }} handleLogout={vi.fn()} />
        </MemoryRouter>
    );

const testsLink = () => document.querySelector('a[data-tooltip="Tests"]');

describe('DesktopNavRail Tests entry', () => {
    it('links students to /tests', () => {
        renderRail({ role: 'student', username: 's1' });

        expect(testsLink()).toHaveAttribute('href', '/tests');
        expect(testsLink()).not.toHaveClass('active');
    });

    it('shows it to admins too', () => {
        renderRail({ role: 'admin', username: 'a1' });

        expect(testsLink()).toBeInTheDocument();
    });

    it('is active on the test list, a test and a result', () => {
        for (const path of ['/tests', '/tests/grades-3-5', '/tests/results/4']) {
            const { unmount } = renderRail({ role: 'student' }, path);
            expect(testsLink()).toHaveClass('active');
            unmount();
        }
    });

    it('is not active elsewhere', () => {
        renderRail({ role: 'student' }, '/profile');

        expect(testsLink()).not.toHaveClass('active');
    });
});

describe('DesktopNavRail Activity entry', () => {
    const activityLink = () => document.querySelector('a[data-tooltip="Activity"]');

    it('links to /activity only for users who have activity', () => {
        const { unmount } = renderRail({ role: 'student' });
        expect(activityLink()).toBeNull();
        unmount();

        renderRail({ role: 'student', has_activity: true }, '/activity');
        expect(activityLink()).toHaveAttribute('href', '/activity');
        expect(activityLink()).toHaveClass('active');
    });

    it('shows the unread count and names it', () => {
        auth.activityUnreadCount = 3;
        renderRail({ role: 'student', has_activity: true });
        auth.activityUnreadCount = 0;

        expect(activityLink()).toHaveTextContent('3');
        expect(activityLink()).toHaveAttribute('aria-label', 'Activity, 3 unread');
    });
});

describe('DesktopNavRail accessible names', () => {
    it('gives every link and button the name of its tooltip', () => {
        renderRail({ role: 'admin', slug: 's', achievement_count: 1, duck_balance: 1, packets: 1 });

        const items = [...document.querySelectorAll('.desktop-nav-rail [data-tooltip]')];
        expect(items.length).toBeGreaterThan(8);
        items.forEach((el) => {
            const name = el.getAttribute('aria-label') || el.querySelector('img')?.getAttribute('alt');
            expect(name).toBeTruthy();
        });
        expect(document.querySelector('a[data-tooltip="Chat"]')).toHaveAttribute('aria-label', 'Chat');
    });
});

describe('DesktopNavRail landmark', () => {
    it('is a named navigation landmark holding every link', () => {
        renderRail({ role: 'admin' });

        const rail = screen.getByRole('navigation', { name: 'Main' });
        screen.getAllByRole('link').forEach((link) => expect(rail).toContainElement(link));
    });
});

describe('DesktopNavRail current page', () => {
    const link = (name) => document.querySelector(`a[data-tooltip="${name}"]`);

    it('marks the link of this page as current, and no other', () => {
        renderRail({ role: 'student' }, '/profile');

        expect(link('Profile')).toHaveAttribute('aria-current', 'page');
        expect(document.querySelectorAll('[aria-current]')).toHaveLength(1);
    });

    it('marks a section link as holding the current page', () => {
        renderRail({ role: 'student' }, '/tests/results/4');

        expect(link('Tests')).toHaveAttribute('aria-current', 'true');
    });
});
