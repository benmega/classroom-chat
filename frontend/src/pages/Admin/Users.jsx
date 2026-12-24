import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { 
    Search, 
    Plus, 
    ArrowUpCircle,
    Package,
    Key, 
    Trash2, 
    Shield,
    ChevronLeft,
    ChevronDown,
    ChevronUp,
    Users as UsersIcon,
    MessageSquare,
    MessageSquareOff,
    MoreVertical
} from 'lucide-react';
import SmartImage from '../../components/common/SmartImage';
import ColumnFilterDropdown from '../../components/admin/ColumnFilterDropdown';
import { 
    CreateUserModal, 
    AdjustDucksModal, 
    AdjustPacketsModal,
    ResetPasswordModal,
    ManageChildrenModal,
    ConnectionCardModal
} from '../../components/admin/AdminModals';
import '../../components/admin/AdminShared.css';
import './Users.css';
import Skeleton from '../../components/common/Skeleton';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import { getApiUrl } from '../../utils/apiUrl';
import client from '../../api/client';
import toast from 'react-hot-toast';

// Hooks
import { useUsersManagement, USERS_PER_PAGE } from '../../hooks/useUsersManagement';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMediaQuery from '../../hooks/useMediaQuery';
import { getFocusable } from '../../hooks/useModalA11y';

const TABS = [
    { label: 'All', value: '' },
    { label: 'Students', value: 'student' },
    { label: 'Parents', value: 'parent' },
    { label: 'Observers', value: 'observer' },
    { label: 'Admins', value: 'admin' },
];

const STATUS_OPTIONS = [
    { label: 'Active', value: 'active' },
    { label: 'Offline', value: 'offline' },
];

const ACCOUNT_TYPE_OPTIONS = [
    { label: 'Administrator', value: 'admin' },
    { label: 'Observer', value: 'observer' },
    { label: 'Parent', value: 'parent' },
    { label: 'Student', value: 'student' },
];

// The row's cells are clickable for mouse users; this link is what keyboard and screen reader users reach.
// It stops the click so the cell's own handler does not navigate a second time.
const UserNameLink = ({ user }) => {
    const { search, state } = useLocation();
    return (
        <Link to={`/admin/users/${user.id}`} state={{ usersSearch: search, usersList: state?.usersList }} className="name" onClick={(e) => e.stopPropagation()}>
            {user.nickname || user.username}
        </Link>
    );
};

const UserRowActions = ({ u, setModalUser, setActiveModal, handleToggleChat, handleRemoveUser, fetchParentChildren, fetchConnectionCard }) => {
    const [isOpen, setIsOpen] = useState(false);
    const menuRef = React.useRef(null);
    const triggerRef = React.useRef(null);
    const dropdownRef = React.useRef(null);
    const menuId = React.useId();
    // The width at which Users.css turns the menu into a sheet over a dimmed page
    const isSheet = useMediaQuery('(max-width: 800px)');

    React.useEffect(() => {
        const handleClickOutside = (event) => {
            if (menuRef.current && !menuRef.current.contains(event.target)) {
                setIsOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    // For Escape and the menu items: the focused item goes away with the menu, so focus moves to the button that
    // opened it first. A dialog an item opens then returns focus there too.
    const closeMenu = React.useCallback(() => {
        triggerRef.current?.focus();
        setIsOpen(false);
    }, []);

    // Escape closes an open menu. As a sheet, the menu also keeps Tab inside itself.
    React.useEffect(() => {
        if (!isOpen) return undefined;
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                closeMenu();
            } else if (event.key === 'Tab' && isSheet) {
                const items = getFocusable(dropdownRef.current);
                const at = items.indexOf(document.activeElement);
                if (at === -1 || at === (event.shiftKey ? 0 : items.length - 1)) {
                    event.preventDefault();
                    items[event.shiftKey ? items.length - 1 : 0]?.focus();
                }
            }
        };
        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [isOpen, isSheet, closeMenu]);

    // Tabbing on past the menu closes it. A blur to nowhere is left to the mousedown handler above.
    const handleBlur = (event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setIsOpen(false);
    };

    return (
        <div className="action-group">
            
            <div className="kebab-menu-container" ref={menuRef} onBlur={handleBlur}>
                <button
                    type="button"
                    ref={triggerRef}
                    data-testid="kebab-trigger"
                    className={`action-btn kebab-trigger ${isOpen ? 'active' : ''}`}
                    aria-label={`Actions for @${u.username}`}
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? menuId : undefined}
                    onClick={(e) => { e.stopPropagation(); setIsOpen(!isOpen); }}
                >
                    <MoreVertical size={16} aria-hidden="true" />
                </button>
                {isOpen && (
                    <div className="kebab-dropdown" id={menuId} ref={dropdownRef}>
                        {u.role === 'student' && (
                            <>
                                <button className="kebab-item" onClick={(e) => { e.stopPropagation(); closeMenu(); setModalUser(u); setActiveModal('adjust'); }}>
                                    <ArrowUpCircle size={14} style={{marginRight:'8px'}} /> Adjust Ducks
                                </button>
                                <button className="kebab-item" onClick={(e) => { e.stopPropagation(); closeMenu(); setModalUser(u); setActiveModal('adjust_packets'); }}>
                                    <Package size={14} style={{marginRight:'8px'}} /> Adjust Packets
                                </button>
                            </>
                        )}
                        <button className="kebab-item" onClick={(e) => { e.stopPropagation(); closeMenu(); setModalUser(u); setActiveModal('reset'); }}>
                            <Key size={14} style={{marginRight:'8px'}} /> Reset Password
                        </button>
                        {u.role === 'parent' && (
                            <button className="kebab-item" onClick={(e) => { e.stopPropagation(); closeMenu(); setModalUser(u); fetchParentChildren(u.id); setActiveModal('manage_children'); }}>
                                <UsersIcon size={14} style={{marginRight:'8px'}} /> Manage Children
                            </button>
                        )}
                        {u.role !== 'admin' && u.role === 'student' && (
                            <button className="kebab-item" onClick={async (e) => { 
                                e.stopPropagation();
                                closeMenu();
                                const success = await fetchConnectionCard(u.id);
                                if (success) {
                                    setModalUser(u); 
                                    setActiveModal('connection_card'); 
                                }
                            }}>
                                <Key size={14} style={{marginRight:'8px'}} /> Connection Card
                            </button>
                        )}
                        {u.role === 'student' && (
                            <button className="kebab-item" onClick={(e) => { e.stopPropagation(); closeMenu(); handleToggleChat(u.id); }} style={{ color: u.can_chat ? 'var(--primary-color)' : 'var(--error-color)' }}>
                                {u.can_chat ? <MessageSquare size={14} style={{marginRight:'8px'}} /> : <MessageSquareOff size={14} style={{marginRight:'8px'}} />}
                                {u.can_chat ? 'Mute Chat' : 'Unmute Chat'}
                            </button>
                        )}
                        {u.role !== 'admin' && (
                            <button className="kebab-item danger" onClick={(e) => { e.stopPropagation(); closeMenu(); handleRemoveUser(u.username); }}>
                                <Trash2 size={14} style={{marginRight:'8px'}} /> Remove User
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

const Users = () => {
    useDocumentTitle('Users · Admin');
    const navigate = useNavigate();
    const { search: locationSearch, state: locationState } = useLocation();
    const openUser = (id) => navigate(`/admin/users/${id}`, { state: { usersSearch: locationSearch, usersList: locationState?.usersList } });
    const [searchParams, setSearchParams] = useSearchParams();

    const [activeRole, setActiveRole] = useState(() => {
        const roleParam = searchParams.get('role') ?? '';
        return TABS.some(tab => tab.value === roleParam) ? roleParam : '';
    });

    // The list view (search, filters, sort, page) is kept in history state, not in the URL, because a
    // search is often a pupil's name. The detail page gets it too and hands it back.
    const [initialView] = useState(() => locationState?.usersList || {});

    const [initialStatusFilter] = useState(() => {
        if (initialView.status) return initialView.status;
        const filterParam = searchParams.get('filter');
        return filterParam === 'online' ? ['active'] : [];
    });

    const handleTabChange = (role) => {
        setActiveRole(role);
        setSearchParams(role ? { role } : {});
    };

    const {
        users,
        isLoading,
        loadFailed,
        fetchUsers,
        page,
        setPage,
        totalPages,
        totalUsers,
        activeModal,
        setActiveModal,
        modalUser,
        setModalUser,
        formLoading,
        formErrors,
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
    } = useUsersManagement(activeRole, initialStatusFilter, initialView);

    const listView = JSON.stringify({
        search: searchTerm,
        page,
        status: statusFilter,
        accountTypes: accountTypeFilter,
        sortBy,
        sortDir
    });
    const storedListView = JSON.stringify(locationState?.usersList);
    useEffect(() => {
        if (listView === storedListView) return;
        navigate({ search: locationSearch }, { replace: true, state: { usersList: JSON.parse(listView) } });
    }, [listView, storedListView, locationSearch, navigate]);

    const activeSort = { sortBy, sortDir };
    const handleSort = (key, dir) => { setSortBy(key); setSortDir(dir); };

    const [expandedParents, setExpandedParents] = useState(new Set());
    const [childrenCache, setChildrenCache] = useState({});

    const toggleParentExpand = async (parentId) => {
        const next = new Set(expandedParents);
        if (next.has(parentId)) {
            next.delete(parentId);
        } else {
            next.add(parentId);
            if (!childrenCache[parentId]) {
                try {
                    const res = await client.get(`/api/admin/parents/${parentId}/children`);
                    setChildrenCache(prev => ({
                        ...prev,
                        [parentId]: res.data.children || []
                    }));
                } catch {
                    // Not cached, and the row stays closed, so the next click tries again.
                    toast.error('Failed to load children for this parent.');
                    next.delete(parentId);
                }
            }
        }
        setExpandedParents(next);
    };

    // Linking in the modal changes what the row's badge and list show.
    const handleModalToggleLink = async (parentId, studentId, isLinked) => {
        const ok = await handleToggleChildLink(parentId, studentId, isLinked);
        if (ok && childrenCache[parentId] !== undefined) {
            try {
                const res = await client.get(`/api/admin/parents/${parentId}/children`);
                setChildrenCache(prev => ({ ...prev, [parentId]: res.data.children || [] }));
            } catch {
                setChildrenCache(prev => {
                    const { [parentId]: _stale, ...rest } = prev;
                    return rest;
                });
                setExpandedParents(prev => {
                    const next = new Set(prev);
                    next.delete(parentId);
                    return next;
                });
            }
        }
        return ok;
    };

    const handleUnlinkChild = async (parentId, childId) => {
        if (!await handleToggleChildLink(parentId, childId, true)) return;
        setChildrenCache(prev => ({
            ...prev,
            [parentId]: (prev[parentId] || []).filter(c => c.id !== childId)
        }));
    };

    const filteredUsers = users;

    const colCount = activeRole === '' ? 5 : 4;

    // Range shown in the pagination footer ("0" when the list is empty)
    const rangeEnd = Math.min(page * USERS_PER_PAGE, totalUsers);
    const rangeStart = Math.min((page - 1) * USERS_PER_PAGE + 1, rangeEnd);

    if (isLoading) return (
        <div className="admin-users-page">
            <header className="page-header">
                <Skeleton height="40px" width="300px" className="skeleton-title" />
                <Skeleton height="20px" width="500px" />
            </header>
            <div className="users-table-container card">
                {[1, 2, 3, 4, 5].map(i => (
                    <div key={i} data-testid="users-skeleton-row" className="users-skeleton-row">
                        <Skeleton height="60px" />
                    </div>
                ))}
            </div>
        </div>
    );

    return (
        <div className="admin-users-page">
            <AdminPageHeader 
                title="User Directory" 
            >
                <div className="search-bar">
                    <Search size={18} />
                    <input 
                        type="text" 
                        aria-label="Search users"
                        placeholder="Search by name or @username..." 
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                </div>
                <div className="admin-role-tabs">
                    {TABS.map(tab => (
                        <button
                            key={tab.value}
                            type="button"
                            className={`role-tab ${activeRole === tab.value ? 'active' : ''}`}
                            aria-pressed={activeRole === tab.value}
                            onClick={() => handleTabChange(tab.value)}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>
                <button className="primary-btn" onClick={() => setActiveModal('create')}>
                    <Plus size={18} /> {activeRole === 'student' ? 'Add Student' : activeRole === 'parent' ? 'Add Parent' : 'Add User'}
                </button>
            </AdminPageHeader>



            <div className="users-table-container card">
                <table className="users-table">
                    <thead>
                        <tr>
                            {activeRole === '' && (
                                <>
                                    <th>
                                        <ColumnFilterDropdown
                                            label="User Profile"
                                            sortKey="name"
                                            activeSort={activeSort}
                                            onSort={handleSort}
                                        />
                                    </th>
                                    <th>
                                        <ColumnFilterDropdown
                                            label="Account Type"
                                            sortKey="role"
                                            options={ACCOUNT_TYPE_OPTIONS}
                                            selected={accountTypeFilter}
                                            onApply={setAccountTypeFilter}
                                            activeSort={activeSort}
                                            onSort={handleSort}
                                        />
                                    </th>
                                    <th>
                                        <ColumnFilterDropdown
                                            label="Economy"
                                            sortKey="duck_balance"
                                            activeSort={activeSort}
                                            onSort={handleSort}
                                        />
                                    </th>
                                    <th>
                                        <ColumnFilterDropdown
                                            label="Status"
                                            sortKey="is_online"
                                            options={STATUS_OPTIONS}
                                            selected={statusFilter}
                                            onApply={setStatusFilter}
                                            activeSort={activeSort}
                                            onSort={handleSort}
                                        />
                                    </th>
                                    <th className="col-actions">Actions</th>
                                </>
                            )}
                            {activeRole === 'student' && (
                                <>
                                    <th>
                                        <ColumnFilterDropdown
                                            label="Student Profile"
                                            sortKey="name"
                                            activeSort={activeSort}
                                            onSort={handleSort}
                                        />
                                    </th>
                                    <th>
                                        <ColumnFilterDropdown
                                            label="Economy"
                                            sortKey="duck_balance"
                                            activeSort={activeSort}
                                            onSort={handleSort}
                                        />
                                    </th>
                                    <th>
                                        <ColumnFilterDropdown
                                            label="Status"
                                            sortKey="is_online"
                                            options={STATUS_OPTIONS}
                                            selected={statusFilter}
                                            onApply={setStatusFilter}
                                            activeSort={activeSort}
                                            onSort={handleSort}
                                        />
                                    </th>
                                    <th className="col-actions">Actions</th>
                                </>
                            )}
                            {activeRole === 'parent' && (
                                <>
                                    <th>
                                        <ColumnFilterDropdown
                                            label="Parent Profile"
                                            sortKey="name"
                                            activeSort={activeSort}
                                            onSort={handleSort}
                                        />
                                    </th>
                                    <th>Linked Children</th>
                                    <th>
                                        <ColumnFilterDropdown
                                            label="Status"
                                            sortKey="is_online"
                                            options={STATUS_OPTIONS}
                                            selected={statusFilter}
                                            onApply={setStatusFilter}
                                            activeSort={activeSort}
                                            onSort={handleSort}
                                        />
                                    </th>
                                    <th className="col-actions">Actions</th>
                                </>
                            )}
                        </tr>
                    </thead>
                    <tbody>
                        {filteredUsers.length > 0 ? (
                            filteredUsers.map(u => (
                                <React.Fragment key={u.id}>
                                    {activeRole === '' && (
                                        <tr className={u.role === 'admin' ? 'admin-row' : ''}>
                                            <td onClick={() => openUser(u.id)} className="col-profile cursor-pointer">
                                                <div className="user-profile-cell">
                                                    <SmartImage 
                                                        src={u.profile_picture ? getApiUrl(`/user/profile_pictures/${u.profile_picture}`) : ''} 
                                                        alt="" 
                                                        className="avatar"
                                                        fallbackType="avatar"
                                                    />
                                                    <div className="info">
                                                        <UserNameLink user={u} />
                                                        <div className="handle">@{u.username}</div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td onClick={() => openUser(u.id)} className="cursor-pointer">
                                                <div className="type-badge">
                                                    {u.role === 'admin' ? (
                                                        <span className="user-role-badge admin"><Shield size={12} /> Administrator</span>
                                                    ) : u.role === 'observer' ? (
                                                        <span className="user-role-badge observer">Observer</span>
                                                    ) : u.role === 'parent' ? (
                                                        <span className="user-role-badge parent">Parent</span>
                                                    ) : (
                                                        <span className="user-role-badge student">Student</span>
                                                    )}
                                                </div>
                                            </td>
                                            <td onClick={() => openUser(u.id)} className="cursor-pointer">
                                                {u.role === 'student' ? (
                                                    <div className="economy-info">
                                                        <div className="duck-count">🦆 {(u.duck_balance ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
                                                        <div className="packet-count" style={{ fontSize: '0.8rem', color: (u.packets < 0 ? 'var(--error-color, #ff4444)' : 'var(--text-muted)') }}>📦 {(u.packets ?? 0).toLocaleString(undefined, { maximumFractionDigits: 4 })}</div>
                                                        <div className="level-info">Lvl: {u.total_levels || 0}</div>
                                                    </div>
                                                ) : (
                                                    <div className="economy-empty" style={{ color: 'var(--text-muted)', textAlign: 'center' }}>—</div>
                                                )}
                                            </td>
                                            <td onClick={() => openUser(u.id)} className="cursor-pointer">
                                                <div className={`status-indicator ${u.is_online ? 'online' : 'offline'}`}>
                                                    <span className="dot"></span>
                                                    {u.is_online ? 'Active' : 'Offline'}
                                                </div>
                                            </td>
                                            <td className="col-actions">
                                                <UserRowActions 
                                                    u={u} 
                                                    setModalUser={setModalUser} 
                                                    setActiveModal={setActiveModal} 
                                                    handleToggleChat={handleToggleChat} 
                                                    handleRemoveUser={handleRemoveUser} 
                                                    fetchParentChildren={fetchParentChildren} 
                                                    fetchConnectionCard={fetchConnectionCard} 
                                                />
                                            </td>
                                        </tr>
                                    )}

                                    {activeRole === 'student' && (
                                        <tr>
                                            <td onClick={() => openUser(u.id)} className="col-profile cursor-pointer">
                                                <div className="user-profile-cell">
                                                    <SmartImage 
                                                        src={u.profile_picture ? getApiUrl(`/user/profile_pictures/${u.profile_picture}`) : ''} 
                                                        alt="" 
                                                        className="avatar"
                                                        fallbackType="avatar"
                                                    />
                                                    <div className="info">
                                                        <UserNameLink user={u} />
                                                        <div className="handle">@{u.username}</div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td onClick={() => openUser(u.id)} className="cursor-pointer">
                                                <div className="economy-info">
                                                    <div className="duck-count">🦆 {(u.duck_balance ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}</div>
                                                    <div className="packet-count" style={{ fontSize: '0.8rem', color: (u.packets < 0 ? 'var(--error-color, #ff4444)' : 'var(--text-muted)') }}>📦 {(u.packets ?? 0).toLocaleString(undefined, { maximumFractionDigits: 4 })}</div>
                                                    <div className="level-info">Lvl: {u.total_levels || 0}</div>
                                                </div>
                                            </td>
                                            <td onClick={() => openUser(u.id)} className="cursor-pointer">
                                                <div className={`status-indicator ${u.is_online ? 'online' : 'offline'}`}>
                                                    <span className="dot"></span>
                                                    {u.is_online ? 'Active' : 'Offline'}
                                                </div>
                                            </td>
                                            <td className="col-actions">
                                                <UserRowActions 
                                                    u={u} 
                                                    setModalUser={setModalUser} 
                                                    setActiveModal={setActiveModal} 
                                                    handleToggleChat={handleToggleChat} 
                                                    handleRemoveUser={handleRemoveUser} 
                                                    fetchParentChildren={fetchParentChildren} 
                                                    fetchConnectionCard={fetchConnectionCard} 
                                                />
                                            </td>
                                        </tr>
                                    )}

                                    {activeRole === 'parent' && (
                                        <>
                                            <tr>
                                                <td onClick={() => openUser(u.id)} className="col-profile cursor-pointer">
                                                    <div className="user-profile-cell">
                                                        <SmartImage 
                                                            src={u.profile_picture ? getApiUrl(`/user/profile_pictures/${u.profile_picture}`) : ''} 
                                                            alt="" 
                                                            className="avatar"
                                                            fallbackType="avatar"
                                                        />
                                                        <div className="info">
                                                            <UserNameLink user={u} />
                                                            <div className="handle">@{u.username}</div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td>
                                                    <div className="children-count-badge">
                                                        <UsersIcon size={14} />
                                                        {childrenCache[u.id] !== undefined
                                                            ? `${childrenCache[u.id].length} ${childrenCache[u.id].length === 1 ? 'Child' : 'Children'}`
                                                            : 'Children'
                                                        }
                                                        <button
                                                            type="button"
                                                            data-testid="expand-btn" className="action-btn expand-btn"
                                                            onClick={() => toggleParentExpand(u.id)}
                                                            title={expandedParents.has(u.id) ? 'Collapse' : 'Expand'}
                                                            aria-label={`${expandedParents.has(u.id) ? 'Collapse' : 'Expand'} children of @${u.username}`}
                                                            aria-expanded={expandedParents.has(u.id)}
                                                            style={{ marginLeft: '8px', width: '28px', height: '28px' }}
                                                        >
                                                            {expandedParents.has(u.id) ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                                                        </button>
                                                    </div>
                                                </td>
                                                <td onClick={() => openUser(u.id)} className="cursor-pointer">
                                                    <div className={`status-indicator ${u.is_online ? 'online' : 'offline'}`}>
                                                        <span className="dot"></span>
                                                        {u.is_online ? 'Active' : 'Offline'}
                                                    </div>
                                                </td>
                                                <td className="col-actions">
                                                    <UserRowActions 
                                                        u={u} 
                                                        setModalUser={setModalUser} 
                                                        setActiveModal={setActiveModal} 
                                                        handleToggleChat={handleToggleChat} 
                                                        handleRemoveUser={handleRemoveUser} 
                                                        fetchParentChildren={fetchParentChildren} 
                                                        fetchConnectionCard={fetchConnectionCard} 
                                                    />
                                                </td>
                                            </tr>
                                            {expandedParents.has(u.id) && (
                                                <tr data-testid="expanded-children-row" className="expanded-children-row">
                                                    <td colSpan="4">
                                                        <div className="children-list-container">
                                                            {childrenCache[u.id] === undefined ? (
                                                                <div style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>Loading…</div>
                                                            ) : childrenCache[u.id].length === 0 ? (
                                                                <div style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>No linked children</div>
                                                            ) : (
                                                                childrenCache[u.id].map(child => (
                                                                    <div className="child-item" key={child.id}>
                                                                        <div className="user-profile-cell">
                                                                            <SmartImage 
                                                                                src={child.profile_picture ? getApiUrl(`/user/profile_pictures/${child.profile_picture}`) : ''} 
                                                                                alt="" 
                                                                                className="avatar"
                                                                                fallbackType="avatar"
                                                                            />
                                                                            <div className="info">
                                                                                <div className="name">{child.nickname || child.username}</div>
                                                                                <div className="handle">@{child.username}</div>
                                                                            </div>
                                                                        </div>
                                                                        <button
                                                                            data-testid="child-unlink-btn" className="action-btn delete child-unlink-btn"
                                                                            onClick={() => handleUnlinkChild(u.id, child.id)}
                                                                            disabled={formLoading}
                                                                            title="Unlink this child"
                                                                        >
                                                                            <Trash2 size={14} /> <span style={{ fontSize: '0.75rem', marginLeft: '4px' }}>Unlink</span>
                                                                        </button>
                                                                    </div>
                                                                ))
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </>
                                    )}
                                </React.Fragment>
                            ))
                        ) : (
                            <tr>
                                <td colSpan={colCount} className="empty-row">
                                    {loadFailed ? (
                                        <>
                                            Failed to load users.{' '}
                                            <button type="button" className="pagination-btn" onClick={() => fetchUsers(page)}>Retry</button>
                                        </>
                                    ) : (searchTerm.trim() || statusFilter?.length || accountTypeFilter?.length)
                                        ? 'No users found matching your search.'
                                        : 'No users yet.'}
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
                
                <div className="pagination-container">
                    <div className="pagination-info">
                        Showing <strong>{totalUsers === 0 ? 0 : `${rangeStart}-${rangeEnd}`}</strong> of <strong>{totalUsers}</strong> users
                    </div>
                    <div className="pagination-controls">
                        <button 
                            className="pagination-btn" 
                            onClick={() => setPage(page - 1)}
                            disabled={page <= 1}
                        >
                            <ChevronLeft size={16} /> Previous
                        </button>
                        <div className="pagination-pages">
                            <span className="page-indicator">Page <strong>{page}</strong> of {totalPages}</span>
                        </div>
                        <button 
                            className="pagination-btn" 
                            onClick={() => setPage(page + 1)}
                            disabled={page >= totalPages}
                        >
                            Next <ChevronLeft size={16} className="icon-rotate-180" />
                        </button>
                    </div>
                </div>
            </div>

            <CreateUserModal 
                isOpen={activeModal === 'create'} 
                onClose={() => setActiveModal(null)} 
                onSubmit={handleCreateUser} 
                formErrors={formErrors} 
                loading={formLoading} 
                defaultRole={activeRole || 'student'}
            />

            <AdjustDucksModal 
                isOpen={activeModal === 'adjust'} 
                onClose={() => { setActiveModal(null); setModalUser(null); }} 
                onSubmit={handleAdjustDucks} 
                user={modalUser} 
                users={users} 
                formErrors={formErrors} 
                loading={formLoading} 
            />

            <AdjustPacketsModal 
                isOpen={activeModal === 'adjust_packets'} 
                onClose={() => { setActiveModal(null); setModalUser(null); }} 
                onSubmit={handleAdjustPackets} 
                user={modalUser} 
                users={users} 
                formErrors={formErrors} 
                loading={formLoading} 
            />

            <ResetPasswordModal 
                isOpen={activeModal === 'reset'} 
                onClose={() => { setActiveModal(null); setModalUser(null); }} 
                onSubmit={handleResetPassword} 
                user={modalUser} 
                formErrors={formErrors} 
                loading={formLoading} 
            />

            <ManageChildrenModal 
                isOpen={activeModal === 'manage_children'} 
                onClose={() => { setActiveModal(null); setModalUser(null); }} 
                parent={modalUser}
                students={students}
                parentChildren={parentChildren}
                onToggleLink={handleModalToggleLink}
                loading={formLoading}
            />

            <ConnectionCardModal 
                isOpen={activeModal === 'connection_card'} 
                onClose={() => { setActiveModal(null); setModalUser(null); setConnectionCode(null); }} 
                student={modalUser}
                connectionCode={connectionCode}
            />

        </div>
    );
};

export default Users;
