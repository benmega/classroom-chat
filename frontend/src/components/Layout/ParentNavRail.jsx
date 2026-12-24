import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, LogOut, User, MessageSquare, RefreshCw } from 'lucide-react';
import { getApiUrl } from '../../utils/apiUrl';
import useParentChildren from '../../hooks/useParentChildren';

const ParentNavRail = ({ user, handleLogout }) => {
    const location = useLocation();
    const isObserver = user?.role === 'observer';
    const { children, error: childrenError, retry: retryChildren } = useParentChildren(!isObserver);
    const dashboardPath = isObserver ? '/observer/dashboard' : '/parent/dashboard';

    const isActive = (path) => location.pathname === path;
    const isReportActive = (childId) => location.pathname === `/parent/report/${childId}`;

    return (
        <nav className="desktop-nav-rail" aria-label="Main">
            {/* Logo */}
            <Link to={dashboardPath} className="nav-rail-logo" data-tooltip="Classroom Chat">
                <img src="/images/logo.png" alt="Classroom Chat Logo" />
            </Link>

            {/* Center nav items */}
            <div className="nav-rail-center">
                {/* Home / Dashboard */}
                <div className={`nav-rail-item-container ${isActive(dashboardPath) ? 'active' : ''}`}>
                    <div className="nav-rail-indicator" />
                    <Link
                        to={dashboardPath}
                        className={`nav-rail-item ${isActive(dashboardPath) ? 'active' : ''}`}
                        data-tooltip="Dashboard"
                        aria-current={isActive(dashboardPath) ? 'page' : undefined}
                        aria-label="Dashboard"
                    >
                        <Home size={20} />
                    </Link>
                </div>

                {!isObserver && childrenError && children.length === 0 && (
                    <div className="nav-rail-item-container">
                        <div className="nav-rail-indicator" />
                        <button
                            type="button"
                            className="nav-rail-item logout-btn-rail"
                            onClick={retryChildren}
                            data-tooltip="Retry children"
                            aria-label="Children not loaded. Retry"
                        >
                            <RefreshCw size={20} />
                        </button>
                    </div>
                )}

                {/* Divider if we have children */}
                {!isObserver && children.length > 0 && (
                    <div className="nav-rail-divider" />
                )}

                {/* Dynamic Child Links */}
                {!isObserver && children.map((child) => {
                    const active = isReportActive(child.id);
                    const displayName = child.nickname || child.username;
                    
                    return (
                        <div key={child.id} className={`nav-rail-item-container ${active ? 'active' : ''}`}>
                            <div className="nav-rail-indicator" />
                            <Link
                                to={`/parent/report/${child.id}`}
                                className={`nav-rail-item nav-rail-item-child ${active ? 'active' : ''}`}
                                data-tooltip={`${displayName}'s Report`}
                                aria-label={`${displayName}'s Report`}
                                aria-current={active ? 'page' : undefined}
                            >
                                {child.profile_picture_url && !child.profile_picture_url.includes('Default_pfp.jpg') ? (
                                    <img
                                        src={getApiUrl(child.profile_picture_url)}
                                        alt={displayName}
                                        className="nav-rail-avatar"
                                    />
                                ) : (
                                    <div className="nav-rail-avatar-fallback">
                                        {displayName.slice(0, 2).toUpperCase()}
                                    </div>
                                )}
                            </Link>
                        </div>
                    );
                })}
            </div>

            {/* Bottom — logout */}
            <div className="nav-rail-bottom">
                <div className="nav-rail-item-container logout-container">
                    <div className="nav-rail-indicator" />
                    <button
                        onClick={handleLogout}
                        className="nav-rail-item logout-btn-rail"
                        data-tooltip="Logout"
                        aria-label="Logout"
                    >
                        <LogOut size={20} />
                    </button>
                </div>
            </div>
        </nav>
    );
};

export default ParentNavRail;
