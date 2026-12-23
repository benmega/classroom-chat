import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * A back handler for a page's Back button. History back does nothing useful when the page was opened directly
 * (new tab, bookmark, shared link): React Router marks that first entry with the key "default", and then the
 * handler goes to `fallback` instead.
 */
const useGoBack = (fallback) => {
    const navigate = useNavigate();
    const { key } = useLocation();
    return useCallback(() => {
        if (key === 'default') navigate(fallback, { replace: true });
        else navigate(-1);
    }, [key, navigate, fallback]);
};

export default useGoBack;
