import React, { useEffect, useRef } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Home, User, Shield, FileCheck, History, RefreshCw, X, LogOut, MessageSquare, ShoppingCart, Map, Award, Settings, ClipboardCheck } from 'lucide-react';
import useAuthStore from '../../store/useAuthStore';
import { getApiUrl } from '../../utils/apiUrl';
import useParentChildren from '../../hooks/useParentChildren';
import useModalA11y from '../../hooks/useModalA11y';
import { MOBILE_SIDEBAR_ID } from './layoutIds';

// Above this width the sidebar is display:none (the nav rail takes over), see Layout.css.
const DESKTOP_QUERY = '(min-width: 801px)';

const MobileSidebar = ({ user, isParent, isObserver = false, isSidebarOpen, setSidebarOpen, handleLogout, onContactTeacher }) => {
    const { unreadCount, activityUnreadCount } = useAuthStore();
    const { children, error: childrenError, retry: retryChildren } = useParentChildren(isParent && !isObserver);

    const close = () => setSidebarOpen(false);

    // While open: Escape closes, Tab stays inside, focus moves in and returns to the hamburger on close.
    const asideRef = useRef(null);
    useModalA11y({ isOpen: isSidebarOpen, onClose: close, containerRef: asideRef, inertSiblings: true });

    // Widening the window past the breakpoint hides the sidebar for good; close it so a trapped Tab cannot
    // outlive the drawer it belonged to.
    const closeRef = useRef(close);
    useEffect(() => {
        closeRef.current = close;
    });
    useEffect(() => {
        if (!isSidebarOpen || typeof window.matchMedia !== 'function') return undefined;
        const desktop = window.matchMedia(DESKTOP_QUERY);
        const onChange = (e) => { if (e.matches) closeRef.current(); };
        desktop.addEventListener('change', onChange);
        return () => desktop.removeEventListener('change', onChange);
    }, [isSidebarOpen]);

    return (
        <>
            {/* A real button so assistive tech can find "Close menu". Out of the tab order on purpose: the close
                button inside the sidebar and Escape do the same for a keyboard user. */}
            <button type="button" tabIndex={-1} aria-label="Close menu" inert={!isSidebarOpen} data-modal-backdrop
                className={`mobile-overlay ${isSidebarOpen ? 'show' : ''}`}
                onClick={close}
            ></button>

            {/* inert while closed: the links are slid off-screen, not removed, so without it Tab walks through them */}
            <aside id={MOBILE_SIDEBAR_ID} ref={asideRef} tabIndex={-1} inert={!isSidebarOpen}
                role={isSidebarOpen ? 'dialog' : undefined} aria-modal={isSidebarOpen ? true : undefined}
                className={`mobile-sidebar ${isSidebarOpen ? 'open' : ''}`} aria-label="Navigation">
                <div className="sidebar-header">
                    <div className="sidebar-logo">
                        <img src="/images/logo.png" alt="Logo" />
                    </div>
                    <button className="sidebar-close" onClick={close} aria-label="Close navigation" data-autofocus>
                        <X size={24} />
                    </button>
                </div>
 
                <nav className="sidebar-nav">
                    <ul>
                        {isObserver ? (
                            <li>
                                <NavLink end to="/observer/dashboard" onClick={close}>
                                    <Home size={18} /> Dashboard
                                </NavLink>
                            </li>
                        ) : isParent ? (

                            <>
                                <li>
                                    <NavLink end to="/parent/dashboard" onClick={close}>
                                        <Home size={18} /> Dashboard
                                    </NavLink>
                                </li>
                                <li>
                                    <button onClick={() => { onContactTeacher(); close(); }} className="sidebar-link-btn">
                                        <MessageSquare size={18} /> Message Teacher
                                    </button>
                                </li>


                                {childrenError && children.length === 0 && (
                                    <li>
                                        <p className="sidebar-nav-section-label" role="alert">Children not loaded</p>
                                        <button type="button" className="sidebar-link-btn" onClick={retryChildren}>
                                            <RefreshCw size={18} /> Retry
                                        </button>
                                    </li>
                                )}

                                {children.length > 0 && (
                                    <>
                                        <li className="sidebar-nav-section-label">My Children</li>
                                        {children.map((child) => {
                                            const displayName = child.nickname || child.username;
                                            return (
                                                <li key={child.id}>
                                                    <NavLink end to={`/parent/report/${child.id}`} onClick={close}>
                                                        {child.profile_picture_url && !child.profile_picture_url.includes('Default_pfp.jpg') ? (
                                                            <img
                                                                src={getApiUrl(child.profile_picture_url)}
                                                                alt=""
                                                                className="sidebar-child-avatar"
                                                            />
                                                        ) : (
                                                            <div className="sidebar-child-avatar-fallback" aria-hidden="true">
                                                                {displayName.slice(0, 2).toUpperCase()}
                                                            </div>
                                                        )}
                                                        {displayName}'s Report
                                                    </NavLink>
                                                </li>
                                            );
                                        })}
                                    </>
                                )}
                            </>
                        ) : (

                            <>
                                <li>
                                    <NavLink end to="/chat" onClick={close}>
                                        <div className="nav-badge-container sidebar-badge-row">
                                            <MessageSquare size={18} />
                                            <span style={{ marginLeft: '12px', flexGrow: 1 }}>Chat</span>
                                            {unreadCount > 0 && (
                                                <span className="nav-unread-badge mobile-badge">{unreadCount}</span>
                                            )}
                                        </div>
                                    </NavLink>
                                </li>

                                <li>
                                    <NavLink end to="/profile" onClick={close}><User size={18} /> Profile</NavLink>
                                </li>

                                <li>
                                    <NavLink to={user?.slug ? `/course-progress/${user.slug}` : '/profile'} onClick={close}>
                                        <Map size={18} /> Learning Path
                                    </NavLink>
                                </li>

                                <li>
                                    <NavLink end to="/tests" onClick={close}><ClipboardCheck size={18} /> Tests</NavLink>
                                </li>

                                {(user?.achievement_count ?? 0) > 0 && (
                                    <li>
                                        <NavLink end to="/achievements" onClick={close}><Award size={18} /> Achievements</NavLink>
                                    </li>
                                )}

                                {user?.role === 'admin' && (
                                    <li><NavLink end to="/admin" onClick={close}><Shield size={18} /> Admin Panel</NavLink></li>
                                )}

                                {user?.has_activity && (
                                    <li>
                                        <NavLink end to="/activity" onClick={close}>
                                            <div className="nav-badge-container sidebar-badge-row">
                                                <History size={18} />
                                                <span style={{ marginLeft: '12px', flexGrow: 1 }}>Activity</span>
                                                {activityUnreadCount > 0 && (
                                                    <span className="nav-unread-badge mobile-badge">{activityUnreadCount}</span>
                                                )}
                                            </div>
                                        </NavLink>
                                    </li>
                                )}

                                {(user?.duck_balance ?? 0) > 0 && (
                                    <li><NavLink end to="/bit-shift" onClick={close}><RefreshCw size={18} /> Bit Shift</NavLink></li>
                                )}

                                {Math.abs(user?.packets ?? 0) > 0.00001 && (
                                    <li><NavLink end to="/shop" onClick={close}><ShoppingCart size={18} /> Reward Shop</NavLink></li>
                                )}

                                {/* A plain Link: Learning Path is the entry for this page, so only that one reads as current */}
                                <li>
                                    <Link to={user?.slug ? `/course-progress/${user.slug}` : '/profile'} state={{ openSubmit: true }} onClick={close}>
                                        <FileCheck size={18} /> Submit Work
                                    </Link>
                                </li>
                            </>
                        )}


                        <li><NavLink end to="/settings" onClick={close}><Settings size={18} /> Settings</NavLink></li>
                    </ul>
                </nav>

                <div className="sidebar-footer">
                    <button onClick={() => { handleLogout(); close(); }} className="sidebar-logout">
                        <LogOut size={18} /> Logout
                    </button>
                </div>
            </aside>
        </>
    );
};

export default MobileSidebar;
