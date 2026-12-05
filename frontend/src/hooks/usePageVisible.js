import { useSyncExternalStore } from 'react';

const subscribe = (onChange) => {
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
};

const isVisible = () => !document.hidden;

/** False while the tab is in the background or the window is minimised. */
const usePageVisible = () => useSyncExternalStore(subscribe, isVisible);

export default usePageVisible;
