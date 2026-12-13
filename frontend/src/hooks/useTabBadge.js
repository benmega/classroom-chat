import { useEffect } from 'react';
import { stripUnreadPrefix } from './useDocumentTitle';

export const UNREAD_ICON = '/favicon-unread.ico';

/**
 * Shows unread messages on the browser tab: "(3) Chat · Classroom Chat" and a dot on the favicon.
 * Pages set their own titles (useDocumentTitle), so the count is put back whenever the title changes.
 */
const useTabBadge = (count) => {
    useEffect(() => {
        const apply = () => {
            const bare = stripUnreadPrefix(document.title);
            const next = count > 0 ? `(${count}) ${bare}` : bare;
            // Only on a difference: writing the title is itself a change the observer sees
            if (document.title !== next) document.title = next;
        };
        apply();
        const observer = new MutationObserver(apply);
        observer.observe(document.head, { childList: true, characterData: true, subtree: true });
        return () => {
            observer.disconnect();
            document.title = stripUnreadPrefix(document.title);
        };
    }, [count]);

    const hasUnread = count > 0;
    useEffect(() => {
        const icon = document.querySelector('link[rel="icon"]');
        if (!hasUnread || !icon) return undefined;
        const original = icon.getAttribute('href');
        icon.setAttribute('href', UNREAD_ICON);
        return () => icon.setAttribute('href', original);
    }, [hasUnread]);
};

export default useTabBadge;
