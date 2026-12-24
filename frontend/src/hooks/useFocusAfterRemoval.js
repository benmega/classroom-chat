import { useCallback, useEffect, useRef } from 'react';

// Where focus may land. Text fields are left out: focusing one opens a phone's keyboard.
const ACTIONS = 'a[href], button:not([disabled]), input[type="checkbox"]';

const cardsIn = (list) => Array.from(list?.querySelectorAll('[data-focus-key]') ?? []);

/**
 * For a list whose actions remove the card (or the button) that holds keyboard focus. Call the returned
 * function with the card's `data-focus-key` just before the state update. After the render, focus goes to the
 * first action of that card if it is still listed, else of the card that took its place, else to
 * `getFallback()`. Focus the user has since moved elsewhere is left alone.
 */
const useFocusAfterRemoval = (listRef, getFallback) => {
    const planned = useRef(null);

    useEffect(() => {
        if (!planned.current) return;
        const { key, index } = planned.current;
        planned.current = null;
        const cards = cardsIn(listRef.current);
        const card = cards.find((el) => el.dataset.focusKey === key) || cards[Math.min(index, cards.length - 1)];
        (card?.querySelector(ACTIONS) || getFallback())?.focus();
    });

    return useCallback((key) => {
        const cards = cardsIn(listRef.current);
        const index = cards.findIndex((el) => el.dataset.focusKey === String(key));
        if (index < 0) return;
        const active = document.activeElement;
        if (active && active !== document.body && !cards[index].contains(active)) return;
        planned.current = { key: String(key), index };
    }, [listRef]);
};

export default useFocusAfterRemoval;
