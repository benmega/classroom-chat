import { useState, useEffect, useCallback, useRef } from 'react';
import client from '../api/client';
import { getErrorMessage } from '../utils/apiError';
import { useAdminUserActions } from './useAdminUserActions';
import toast from 'react-hot-toast';
import adminCache from '../utils/adminCache';

export const buildUsersCacheKey = (role, page, search, status, accountTypes, sortBy, sortDir) => {
    const statusPart = Array.isArray(status) ? status.join(',') : (status || '');
    const accountPart = Array.isArray(accountTypes) ? accountTypes.join(',') : (accountTypes || '');
    return `admin_users_${role || ''}_${page}_${search || ''}_${statusPart}_${accountPart}_${sortBy || ''}_${sortDir || ''}`;
};

export const USERS_PER_PAGE = 50;

// initialView restores a list the user is coming back to: search, page, filters and sort.
export const useUsersManagement = (role = '', initialStatusFilter = [], initialView = {}) => {
    const {
        search: initialSearch = '',
        page: initialPage = 1,
        accountTypes: initialAccountTypes = [],
        sortBy: initialSortBy = '',
        sortDir: initialSortDir = 'asc',
    } = initialView;
    const initialKey = buildUsersCacheKey(role, initialPage, initialSearch, initialStatusFilter, initialAccountTypes, initialSortBy, initialSortDir);
    const initialCached = adminCache.get(initialKey);
    const initialUsers = initialCached?.users || (Array.isArray(initialCached) ? initialCached : []);
    const initialTotalUsers = initialCached?.total !== undefined ? initialCached.total : (Array.isArray(initialCached) ? initialCached.length : 0);
    const initialTotalPages = initialCached?.pages || 1;
    const initialStats = initialCached?.stats || { online: 0, admins: 0, pending: 0 };

    const [users, setUsers] = useState(initialUsers);
    const [isLoading, setIsLoading] = useState(!initialCached);
    const [isRefreshing, setIsRefreshing] = useState(!!initialCached);
    const [loadFailed, setLoadFailed] = useState(false);
    const [page, setPage] = useState(initialPage);
    const [totalPages, setTotalPages] = useState(initialTotalPages);
    const [totalUsers, setTotalUsers] = useState(initialTotalUsers);
    const [activeModal, setActiveModalState] = useState(null);
    const [modalUser, setModalUser] = useState(null);
    const [formLoading, setFormLoading] = useState(false);
    const [formErrors, setFormErrors] = useState({});
    // The modals share one error object, so opening or closing one starts it empty.
    const setActiveModal = useCallback((modal) => {
        setFormErrors({});
        setActiveModalState(modal);
    }, []);
    const [stats, setStats] = useState(initialStats);
    const [connectionCode, setConnectionCode] = useState(null);
    const [searchTerm, setSearchTerm] = useState(initialSearch);
    const [debouncedSearchTerm, setDebouncedSearchTerm] = useState(initialSearch);

    // Excel-style column filters & sorting
    const [statusFilter, setStatusFilter] = useState(initialStatusFilter); // subset of ['active', 'offline']
    const [accountTypeFilter, setAccountTypeFilter] = useState(initialAccountTypes); // subset of ['admin', 'parent', 'student']
    const [sortBy, setSortBy] = useState(initialSortBy);
    const [sortDir, setSortDir] = useState(initialSortDir);

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearchTerm(searchTerm);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    // A new role, search, filter or sort starts on page 1 in the same render, so no request goes out for
    // the old page number. The first render keeps the restored page.
    const listKey = JSON.stringify([role, debouncedSearchTerm, statusFilter, accountTypeFilter, sortBy, sortDir]);
    const [pagedList, setPagedList] = useState(listKey);
    if (pagedList !== listKey) {
        setPagedList(listKey);
        setPage(1);
    }

    // Search, filters, sort and page each start a request, and answers can arrive in any order.
    // Only the latest request may update the list, or an older answer would overwrite a newer one.
    const latestRequestRef = useRef(0);

    const fetchUsers = useCallback(async (targetPage = page) => {
        const requestId = ++latestRequestRef.current;
        const isLatest = () => requestId === latestRequestRef.current;
        setIsRefreshing(true);
        try {
            let url = `/api/admin/users?page=${targetPage}&per_page=${USERS_PER_PAGE}`;
            if (role) {
                url += `&role=${role}`;
            }
            if (debouncedSearchTerm) {
                url += `&search=${encodeURIComponent(debouncedSearchTerm)}`;
            }
            if (statusFilter.length > 0) {
                url += `&status=${statusFilter.join(',')}`;
            }
            if (accountTypeFilter.length > 0) {
                url += `&account_types=${accountTypeFilter.join(',')}`;
            }
            if (sortBy) {
                url += `&sort_by=${sortBy}&sort_dir=${sortDir}`;
            }
            const response = await client.get(url);
            if (!isLatest()) return;
            setLoadFailed(false);
            const data = response.data;
            
            if (Array.isArray(data)) {
                setUsers(data);
                setTotalUsers(data.length);
                setTotalPages(1);
            } else {
                setUsers(data.users || []);
                setTotalUsers(data.total || 0);
                setTotalPages(data.pages || 1);
                adminCache.set(buildUsersCacheKey(role, targetPage, debouncedSearchTerm, statusFilter, accountTypeFilter, sortBy, sortDir), data);
                // A page past the end (the last row went, or the list shrank) falls back to the last one.
                if (data.pages && targetPage > data.pages) setPage(data.pages);
                // The page is not read back from the response: the server only echoes the one asked for,
                // and setting it here would re-run the page effect and request the same page twice.
                if (data.stats) setStats(data.stats);
            }
        } catch (error) {
            if (!isLatest()) return;
            console.error('Error fetching users:', error);
            setLoadFailed(true);
            toast.error('Failed to load users list.');
        } finally {
            if (isLatest()) {
                setIsLoading(false);
                setIsRefreshing(false);
            }
        }
    }, [page, debouncedSearchTerm, role, statusFilter, accountTypeFilter, sortBy, sortDir]);

    useEffect(() => {
        fetchUsers(page);
    }, [fetchUsers, page]);

    const { createUser, adjustDucks, adjustPackets, resetPassword, removeUser } = useAdminUserActions({ setFormLoading, setFormErrors });

    // After a modal action succeeds: close the modal and reload the current page.
    const closeAndRefresh = () => {
        setActiveModal(null);
        fetchUsers(page);
    };

    const handleCreateUser = async (e) => {
        e.preventDefault();
        await createUser(new FormData(e.target), closeAndRefresh);
    };

    const handleAdjustDucks = async (e) => {
        e.preventDefault();
        await adjustDucks(new FormData(e.target), closeAndRefresh);
    };

    const handleAdjustPackets = async (e) => {
        e.preventDefault();
        await adjustPackets(new FormData(e.target), closeAndRefresh);
    };

    const handleResetPassword = async (e) => {
        e.preventDefault();
        await resetPassword(Object.fromEntries(new FormData(e.target)), closeAndRefresh);
    };


    const handleRemoveUser = async (username) => {
        await removeUser(username, () => fetchUsers(page));
    };

    const handleToggleChat = async (userId) => {
        try {
            const response = await client.post(`/api/admin/user/${userId}/toggle-chat`);
            // The cached lists hold the old value
            adminCache.invalidate('admin_users');

            // toggle-chat is an @api_response route, so the new value sits under `data`.
            const canChat = response.data.data?.can_chat;
            // Optimistically update the specific user in the users array
            setUsers(prevUsers =>
                prevUsers.map(user =>
                    user.id === userId ? { ...user, can_chat: canChat } : user
                )
            );

            // Optionally re-fetch to ensure consistency if other fields changed
            // fetchUsers(page);
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to toggle chat status.'));
        }
    };

    const [parentChildren, setParentChildren] = useState([]);

    // The Manage Children list needs every student, not the role-filtered page shown behind the modal.
    const [students, setStudents] = useState([]);
    useEffect(() => {
        if (activeModal !== 'manage_children') return undefined;
        let cancelled = false;
        client.get('/api/admin/users?role=student&per_page=1000')
            .then((response) => { if (!cancelled) setStudents(response.data.users || []); })
            .catch(() => { if (!cancelled) toast.error('Failed to load students.'); });
        return () => { cancelled = true; };
    }, [activeModal]);

    // Whose children parentChildren holds: another parent's must not show while this one loads
    const parentChildrenOfRef = useRef(null);

    const fetchParentChildren = async (parentId) => {
        if (parentChildrenOfRef.current !== parentId) setParentChildren([]);
        parentChildrenOfRef.current = parentId;
        try {
            const response = await client.get(`/api/admin/parents/${parentId}/children`);
            if (response.data.success) {
                setParentChildren(response.data.children || []);
            }
        } catch {
            toast.error('Failed to load parent children.');
            setParentChildren([]);
        }
    };

    const handleToggleChildLink = async (parentId, studentId, isLinked) => {
        setFormLoading(true);
        try {
            const endpoint = isLinked ? 'unlink' : 'link';
            const response = await client.post(`/api/admin/parents/${parentId}/${endpoint}/${studentId}`);
            if (response.data.success) {
                adminCache.invalidate('admin_users');
                await fetchParentChildren(parentId);
                return true;
            }
            return false;
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to toggle student link.'));
            return false;
        } finally {
            setFormLoading(false);
        }
    };

    const fetchConnectionCard = async (studentId) => {
        setFormLoading(true);
        try {
            const response = await client.get(`/api/admin/user/${studentId}/connection_card`);
            setConnectionCode(response.data.data?.connection_code || response.data.connection_code);
            return true;
        } catch {
            toast.error('Failed to generate connection card.');
            return false;
        } finally {
            setFormLoading(false);
        }
    };

    const [classrooms, setClassrooms] = useState([]);
    const [classroomCards, setClassroomCards] = useState([]);
    const [isFetchingCards, setIsFetchingCards] = useState(false);

    const fetchClassrooms = useCallback(async () => {
        try {
            const response = await client.get('/api/admin/classrooms');
            setClassrooms(response.data.data?.classrooms || response.data.classrooms || []);
        } catch (error) {
            console.error('Error fetching classrooms:', error);
            toast.error('Failed to load classrooms list.');
        }
    }, []);

    const fetchClassroomCards = async (classroomId) => {
        setIsFetchingCards(true);
        try {
            const response = await client.get(`/api/admin/classrooms/${encodeURIComponent(classroomId)}/connection_cards`);
            setClassroomCards(response.data.data?.cards || response.data.cards || []);
            return true;
        } catch (error) {
            console.error('Error fetching cohort connection cards:', error);
            toast.error('Failed to load cohort connection cards.');
            setClassroomCards([]);
            return false;
        } finally {
            setIsFetchingCards(false);
        }
    };

    return {
        users,
        isLoading,
        isRefreshing,
        loadFailed,
        page,
        setPage,
        totalPages,
        totalUsers,
        stats,
        activeModal,
        setActiveModal,
        modalUser,
        setModalUser,
        formLoading,
        formErrors,
        fetchUsers,
        handleCreateUser,
        handleAdjustDucks,
        handleAdjustPackets,
        handleResetPassword,
        handleRemoveUser,
        parentChildren,
        students,
        fetchParentChildren,
        handleToggleChildLink,
        connectionCode,
        setConnectionCode,
        fetchConnectionCard,
        classrooms,
        fetchClassrooms,
        classroomCards,
        setClassroomCards,
        isFetchingCards,
        fetchClassroomCards,
        searchTerm,
        setSearchTerm,
        handleToggleChat,
        statusFilter,
        setStatusFilter,
        accountTypeFilter,
        setAccountTypeFilter,
        sortBy,
        setSortBy,
        sortDir,
        setSortDir
    };
};
