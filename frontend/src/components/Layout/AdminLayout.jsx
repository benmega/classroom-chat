import React, { useState, useEffect, useRef, Suspense } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import {
    Home,
    LogOut,
    Shield,
    LayoutDashboard,
    FolderKanban,
    Award,
    Settings2,
    Users,
    Menu,
    X,
    ArrowLeftRight,
    School,
    ClipboardList,
    ClipboardCheck,
    Library,
    Inbox
} from 'lucide-react';
import useAuthStore from '../../store/useAuthStore';
import useSidebar from '../../hooks/useSidebar';
import useLogout from '../../hooks/useLogout';
import useMediaQuery from '../../hooks/useMediaQuery';
import useModalA11y from '../../hooks/useModalA11y';
import client from '../../api/client';
import ContentLoader from '../common/ContentLoader';
import SkipLink from '../common/SkipLink';
import { ADMIN_SIDEBAR_ID, MAIN_CONTENT_ID } from './layoutIds';
import '../admin/AdminShared.css';
import './AdminLayout.css';

// At this width and below the rail becomes a slide-in drawer (AdminLayout.css); above it, it is always on screen.
const DRAWER_QUERY = '(max-width: 800px)';

const AdminLayout = ({ children }) => {
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const userRole = useAuthStore((s) => s.user?.role);
    const user = useAuthStore((s) => s.user);
    const { isSidebarOpen, setSidebarOpen } = useSidebar();
    const handleLogout = useLogout();
    const location = useLocation();
    const [reviewCounts, setReviewCounts] = useState({
        pending_users: 0,
        pending_trades: 0,
        pending_projects: 0,
        pending_certificates: 0,
        pending_course_requests: 0,
        pending_submissions: 0,
        total_incomplete: 0
    });

    useEffect(() => {
        const fetchData = async () => {
            try {
                const response = await client.get('/api/admin/review_counts');
                if (response.data?.status === 'success') {
                    setReviewCounts(response.data.data);
                }
            } catch (err) {
                console.error("Failed to fetch review counts", err);
            }
        };

        if (isAuthenticated && userRole === 'admin') {
            fetchData();
            const interval = setInterval(fetchData, 15000); // refresh every 15s
            return () => clearInterval(interval);
        }
    }, [isAuthenticated, userRole]);

    // Close mobile menu on route change. Only a changed path closes it: the sidebar context hands out a
    // new setSidebarOpen on every render, so closing on each run would shut the menu as soon as it opened.
    const lastPathname = useRef(location.pathname);
    const mainRef = useRef(null);
    useEffect(() => {
        if (lastPathname.current === location.pathname) return;
        lastPathname.current = location.pathname;
        setSidebarOpen(false);
        // The page behind the link is new content: move focus to it (not on the first render, and not when the
        // page already put focus inside itself).
        const main = mainRef.current;
        if (main && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
    }, [location.pathname, setSidebarOpen]);

    // Only the drawer layout hides the sidebar, so only there does a closed sidebar leave the tab order (inert)
    // and an open one behave like a dialog: Escape closes, Tab stays inside, focus returns to the hamburger.
    const isDrawer = useMediaQuery(DRAWER_QUERY);
    const sidebarRef = useRef(null);
    const closeSidebar = () => setSidebarOpen(false);
    const drawerOpen = isDrawer && Boolean(isSidebarOpen);
    useModalA11y({ isOpen: drawerOpen, onClose: closeSidebar, containerRef: sidebarRef, inertSiblings: true });

    // Resizing up to the desktop layout leaves no drawer to be open; close it so it does not reappear half-open
    // when the window shrinks again.
    const wasDrawer = useRef(isDrawer);
    useEffect(() => {
        if (wasDrawer.current && !isDrawer) setSidebarOpen(false);
        wasDrawer.current = isDrawer;
    }, [isDrawer, setSidebarOpen]);

    if (!isAuthenticated || user?.role !== 'admin') {
        return (
            <div className="admin-access-denied-container">
                <div className="admin-access-denied-card">
                    <Shield size={64} color="var(--error-color)" />
                    <h1>Access Denied</h1>
                    <p>You do not have administrative permission to view this page. Restricted area.</p>
                    <Link to="/chat" className="btn-back">
                        <Home size={18} /> Back to Site
                    </Link>
                </div>
            </div>
        );
    }

    const navItems = [
        { path: '/admin', label: 'Dashboard', tooltip: 'Admin Dashboard', icon: LayoutDashboard, end: true },
        { path: '/admin/to-review', label: 'To Review', tooltip: 'Items To Review', icon: ClipboardList },
        { path: '/admin/submissions', label: 'Inbox', tooltip: 'Inbox', icon: Inbox },
        { path: '/admin/users', label: 'Users', tooltip: 'User Management', icon: Users },
        { path: '/admin/classes', label: 'Classes', tooltip: 'Classes & Enrolments', icon: School },
        { path: '/admin/library', label: 'Content Library', tooltip: 'Content Library', icon: Library },
        { path: '/admin/tests', label: 'Tests', tooltip: 'Tests', icon: ClipboardCheck },
        { path: '/admin/advanced', label: 'Advanced Panel', tooltip: 'Advanced System CRUD', icon: Settings2 },
        { path: '/chat', label: 'Back to Site', tooltip: 'Return to Main App', icon: Home },
    ];

    const isItemActive = (item) => {
        // /admin lands on /admin/dashboard; only the phone drawer marks Dashboard there, desktop is unchanged
        if (item.end) return location.pathname === item.path || (isDrawer && location.pathname === `${item.path}/dashboard`);
        return item.path !== '/admin' && location.pathname.startsWith(item.path);
    };

    return (
        <div className={`admin-app-container ${isSidebarOpen ? 'mobile-open' : ''}`}>
            <SkipLink targetRef={mainRef} />

            {/* Mobile Overlay: a real button so assistive tech can find "Close menu". Out of the tab order on
                purpose: the close button in the sidebar and Escape do the same for a keyboard user. */}
            <button type="button" tabIndex={-1} aria-label="Close menu" className="admin-mobile-overlay"
                data-modal-backdrop
                onClick={closeSidebar}></button>

            {/* Sidebar. inert while it is a closed drawer: it is slid off-screen, not removed, so Tab would
                otherwise walk through its links. */}
            <aside id={ADMIN_SIDEBAR_ID} ref={sidebarRef} tabIndex={-1} className="admin-sidebar"
                inert={isDrawer && !isSidebarOpen}
                role={drawerOpen ? 'dialog' : undefined} aria-modal={drawerOpen ? true : undefined}
                aria-label="Navigation">
                {/* Logo */}
                <Link
                    className="admin-rail-logo"
                    to="/admin"
                    data-tooltip="Admin HQ Home"
                    title="Admin HQ Home"
                    aria-label="Admin HQ Home"
                >
                    <img src="/images/logo.png" alt="Admin HQ Logo" />
                    <span className="admin-brand-text">Admin HQ</span>
                </Link>

                {/* Mobile close button */}
                <button
                    className="admin-mobile-close mobile-only"
                    onClick={closeSidebar}
                    aria-label="Close sidebar"
                    data-autofocus
                >
                    <X size={22} />
                </button>

                {/* Nav items — center section */}
                <nav className="admin-rail-center" aria-label="Admin">
                    <span className="admin-nav-group-label mobile-only">Management</span>

                    {navItems.map((item) => {
                        const active = isItemActive(item);
                        const tooltipText = item.tooltip || item.label;
                        const pending = {
                            '/admin/to-review': reviewCounts.total_incomplete,
                            '/admin/users': reviewCounts.pending_users,
                            '/admin/submissions': reviewCounts.pending_submissions,
                        }[item.path] || 0;
                        return (
                            <div
                                key={item.path}
                                className={`admin-rail-item-container${active ? ' active' : ''}`}
                            >
                                <div className="admin-rail-indicator" />
                                <NavLink
                                    to={item.path}
                                    end={item.end}
                                    className={({ isActive }) =>
                                        `admin-rail-item${isActive || active ? ' active' : ''}`
                                    }
                                    data-tooltip={tooltipText}
                                    title={tooltipText}
                                    aria-label={pending > 0 ? `${item.label}, ${pending}` : item.label}
                                >
                                    <span className="admin-rail-icon-wrap">
                                        <item.icon size={20} />
                                        {item.path === '/admin/to-review' && reviewCounts.total_incomplete > 0 && (
                                            <span className="admin-nav-badge">{reviewCounts.total_incomplete}</span>
                                        )}
                                        {item.path === '/admin/users' && reviewCounts.pending_users > 0 && (
                                            <span className="admin-nav-badge">{reviewCounts.pending_users}</span>
                                        )}
                                        {item.path === '/admin/submissions' && reviewCounts.pending_submissions > 0 && (
                                            <span className="admin-nav-badge">{reviewCounts.pending_submissions}</span>
                                        )}
                                    </span>
                                    <span className="admin-nav-label">{item.label}</span>
                                    {item.path === '/admin/to-review' && reviewCounts.total_incomplete > 0 && (
                                        <span className="admin-nav-badge mobile-badge">{reviewCounts.total_incomplete}</span>
                                    )}
                                    {item.path === '/admin/users' && reviewCounts.pending_users > 0 && (
                                        <span className="admin-nav-badge mobile-badge">{reviewCounts.pending_users}</span>
                                    )}
                                    {item.path === '/admin/submissions' && reviewCounts.pending_submissions > 0 && (
                                        <span className="admin-nav-badge mobile-badge">{reviewCounts.pending_submissions}</span>
                                    )}
                                </NavLink>
                            </div>
                        );
                    })}
                </nav>

                {/* Bottom section — logout */}
                <div className="admin-rail-bottom">
                    <div className="admin-rail-item-container admin-logout-container">
                        <div className="admin-rail-indicator" />
                        <button
                            onClick={handleLogout}
                            className="admin-rail-item admin-logout-btn"
                            data-tooltip="Logout"
                            title="Logout"
                            aria-label="Logout"
                        >
                            <span className="admin-rail-icon-wrap">
                                <LogOut size={20} />
                            </span>
                            <span className="admin-nav-label">Logout</span>
                        </button>
                    </div>
                </div>
            </aside>

            {/* Mobile Hamburger Button */}
            <div className="admin-mobile-top-bar mobile-only">
                <button
                    type="button"
                    className="admin-hamburger"
                    onClick={() => setSidebarOpen(true)}
                    aria-label="Open Sidebar"
                    aria-controls={ADMIN_SIDEBAR_ID}
                    aria-expanded={Boolean(isSidebarOpen)}
                >
                    <Menu size={24} />
                </button>
                <Link className="admin-top-brand" to="/admin">
                    <img src="/images/logo.png" alt="" />
                    <span>Admin HQ</span>
                </Link>
            </div>

            {/* Main Content Area */}
            {/* main scrolls, so keyboard users need to reach it */}
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
            <main className="admin-body" id={MAIN_CONTENT_ID} ref={mainRef} tabIndex={0}>
                <Suspense fallback={<ContentLoader />}>
                    {children}
                </Suspense>
            </main>
        </div>
    );
};

export default AdminLayout;
