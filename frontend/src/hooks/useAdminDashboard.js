import { useState, useEffect, useCallback, useRef } from 'react';
import client from '../api/client';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../utils/apiError';
import adminCache from '../utils/adminCache';
import { timeZoneParams } from '../utils/timeZone';

export const useAdminDashboard = () => {
    const [timeframe, setTimeframe] = useState(7);
    const cacheKey = `admin_dashboard_${timeframe}`;
    const [dashboardData, setDashboardData] = useState(() => adminCache.get(cacheKey) || null);
    // The timeframe the shown data is for: it lags timeframe until the new range has loaded
    const [dataTimeframe, setDataTimeframe] = useState(timeframe);
    // The last timeframe that actually loaded (null until one has)
    const loadedTimeframeRef = useRef(null);
    const [isLoading, setIsLoading] = useState(() => !adminCache.get(cacheKey));
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [activeModal, setActiveModal] = useState(null);
    const [formLoading, setFormLoading] = useState(false);
    const [pendingToggle, setPendingToggle] = useState(false);
    // The ref blocks a second click before React re-renders with the disabled button.
    const toggleInFlight = useRef(false);

    // A new timeframe or an action's refresh can start a request while an older one is still out, and
    // answers can arrive in any order. Only the latest request may update the dashboard.
    const latestRequestRef = useRef(0);

    // Stale-while-revalidate: a cached payload for the timeframe is shown at once while the
    // request below refreshes it in the background.
    const fetchDashboardData = useCallback(async (days = timeframe) => {
        const requestId = ++latestRequestRef.current;
        const isLatest = () => requestId === latestRequestRef.current;
        const currentCacheKey = `admin_dashboard_${days}`;
        const cached = adminCache.get(currentCacheKey);
        if (cached) {
            setDashboardData(cached);
            setDataTimeframe(days);
            loadedTimeframeRef.current = days;
            setIsLoading(false);
        }
        setIsRefreshing(true);
        try {
            const zone = new URLSearchParams(timeZoneParams());
            const response = await client.get(`/api/admin/dashboard?days=${days}&${zone}`);
            if (!isLatest()) return;
            if (response.data.status === 'success') {
                setDashboardData(response.data.data);
                setDataTimeframe(days);
                loadedTimeframeRef.current = days;
                adminCache.set(currentCacheKey, response.data.data);
            }
        } catch (error) {
            if (!isLatest()) return;
            console.error('Error fetching admin data:', error);
            toast.error('Failed to load dashboard data.');
            // Fall back to the last range that loaded so the chart is not blank behind the new selection
            const loaded = loadedTimeframeRef.current;
            if (loaded !== null) setTimeframe((current) => (current === days ? loaded : current));
        } finally {
            if (isLatest()) {
                setIsLoading(false);
                setIsRefreshing(false);
            }
        }
    }, [timeframe]);

    useEffect(() => {
        fetchDashboardData(timeframe);
    }, [timeframe, fetchDashboardData]);

    const handleToggleMessages = async () => {
        // The endpoint flips the stored value on every call, so never overlap two.
        if (toggleInFlight.current) return;
        toggleInFlight.current = true;
        setPendingToggle(true);
        try {
            const response = await client.post('/api/admin/toggle-message-sending');
            if (response.data.success) {
                adminCache.invalidate('admin_dashboard');
                // Keep the toggle locked until the refetch shows the new state.
                await fetchDashboardData();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to toggle messaging.'));
            // The server may have flipped the value before the reply was lost, so read it back
            adminCache.invalidate('admin_dashboard');
            await fetchDashboardData();
        } finally {
            toggleInFlight.current = false;
            setPendingToggle(false);
        }
    };

    const handleUpdateMultiplier = async (val) => {
        try {
            const response = await client.post('/api/admin/update_duck_multiplier', { multiplier: val });
            if (response.data.success) {
                adminCache.invalidate('admin_dashboard');
                fetchDashboardData();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to update multiplier.'));
        }
    };

    const handleAddBannedWord = async (word, reason) => {
        const trimmed = word.trim();
        if (!trimmed) return false;
        
        try {
            setFormLoading(true);
            const formData = new FormData();
            formData.append('word', trimmed);
            formData.append('reason', reason);
            
            const response = await client.post('/api/admin/add-banned-word', formData);
            if (response.data.success) {
                adminCache.invalidate('admin_dashboard');
                fetchDashboardData();
                return true;
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to add word.'));
        } finally {
            setFormLoading(false);
        }
        return false;
    };

    return {
        dashboardData,
        isLoading,
        isRefreshing,
        activeModal,
        setActiveModal,
        formLoading,
        pendingToggle,
        timeframe,
        setTimeframe,
        isChartStale: dataTimeframe !== timeframe,
        fetchDashboardData,
        handleToggleMessages,
        handleUpdateMultiplier,
        handleAddBannedWord
    };
};
