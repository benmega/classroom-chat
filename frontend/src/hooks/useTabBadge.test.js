import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, beforeEach } from 'vitest';
import useTabBadge, { UNREAD_ICON } from './useTabBadge';
import useDocumentTitle from './useDocumentTitle';

const iconHref = () => document.querySelector('link[rel="icon"]').getAttribute('href');
// The observer answers in a microtask
const settle = () => act(async () => {});

describe('useTabBadge', () => {
    beforeEach(() => {
        document.head.innerHTML = '<link rel="icon" href="/favicon.ico"><title>Classroom Chat</title>';
    });

    const mount = (count) => renderHook(({ n }) => useTabBadge(n), { initialProps: { n: count } });

    it('leaves the tab alone with nothing unread', () => {
        mount(0);

        expect(document.title).toBe('Classroom Chat');
        expect(iconHref()).toBe('/favicon.ico');
    });

    it('shows the count and the marked icon, and removes both once read', () => {
        const { rerender } = mount(0);

        rerender({ n: 3 });
        expect(document.title).toBe('(3) Classroom Chat');
        expect(iconHref()).toBe(UNREAD_ICON);

        rerender({ n: 4 });
        expect(document.title).toBe('(4) Classroom Chat');
        expect(iconHref()).toBe(UNREAD_ICON);

        rerender({ n: 0 });
        expect(document.title).toBe('Classroom Chat');
        expect(iconHref()).toBe('/favicon.ico');
    });

    it('keeps the count when a page sets its own title', async () => {
        mount(2);

        const page = renderHook(() => useDocumentTitle('Reward shop'));
        await settle();
        expect(document.title).toBe('(2) Reward shop · Classroom Chat');

        page.unmount();
        await settle();
        expect(document.title).toBe('(2) Classroom Chat');
    });

    it('does not let a page restore an old count after the badge is gone', async () => {
        const badge = mount(2);
        const page = renderHook(() => useDocumentTitle('Reward shop'));
        await settle();

        badge.unmount();
        expect(document.title).toBe('Reward shop · Classroom Chat');
        expect(iconHref()).toBe('/favicon.ico');

        page.unmount();
        expect(document.title).toBe('Classroom Chat');
    });
});
