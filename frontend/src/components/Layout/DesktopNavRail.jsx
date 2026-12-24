import React from 'react';
import { Link } from 'react-router-dom';
import { 
    User, 
    Shield, 
    Award, 
    FileCheck, 
    MessageSquare, 
    LogOut,
    ShoppingCart,
    RefreshCw,
    Map,
    History,
    Settings,
    ClipboardCheck
} from 'lucide-react';
import useAuthStore from '../../store/useAuthStore';

const DesktopNavRail = ({ user, location, handleLogout }) => {
    const { unreadCount, activityUnreadCount } = useAuthStore();
    // 'page' on the link to this very page, 'true' on the one whose section holds it
    const current = (to, section = to) => {
        if (location.pathname === to) return 'page';
        return location.pathname.startsWith(`${section}/`) ? 'true' : undefined;
    };

    return (
        <nav className="desktop-nav-rail" aria-label="Main">
            <Link to="/chat" className="nav-rail-logo" data-tooltip="Classroom Chat">
                <img src="/images/logo.png" alt="Classroom Chat Logo" />
            </Link>
            
            <div className="nav-rail-center">
                <div className={`nav-rail-item-container ${location.pathname === '/chat' ? 'active' : ''}`}>
                    <div className="nav-rail-indicator" />
                    <Link 
                        to="/chat" 
                        className={`nav-rail-item ${location.pathname === '/chat' ? 'active' : ''}`}
                        data-tooltip="Chat"
                        aria-current={location.pathname === '/chat' ? 'page' : undefined}
                        aria-label="Chat"
                    >
                        <div className="nav-badge-container">
                            <MessageSquare size={20} />
                            {unreadCount > 0 && (
                                <span className="nav-unread-badge">{unreadCount}</span>
                            )}
                        </div>
                    </Link>
                </div>


                <div className={`nav-rail-item-container ${location.pathname.startsWith('/course-progress') ? 'active' : ''}`}>
                    <div className="nav-rail-indicator" />
                    <Link 
                        to={user?.slug ? `/course-progress/${user.slug}` : "/profile"} 
                        className={`nav-rail-item ${location.pathname.startsWith('/course-progress') ? 'active' : ''}`}
                        data-tooltip="Learning Path"
                        aria-current={current(`/course-progress/${user?.slug}`, '/course-progress')}
                        aria-label="Learning Path"
                    >
                        <Map size={20} />
                    </Link>
                </div>

                <div className={`nav-rail-item-container ${location.pathname.startsWith('/tests') ? 'active' : ''}`}>
                    <div className="nav-rail-indicator" />
                    <Link 
                        to="/tests" 
                        className={`nav-rail-item ${location.pathname.startsWith('/tests') ? 'active' : ''}`}
                        data-tooltip="Tests"
                        aria-current={current('/tests')}
                        aria-label="Tests"
                    >
                        <ClipboardCheck size={20} />
                    </Link>
                </div>

                {(user?.achievement_count ?? 0) > 0 && (
                    <div className={`nav-rail-item-container ${location.pathname === '/achievements' ? 'active' : ''}`}>
                        <div className="nav-rail-indicator" />
                        <Link 
                            to="/achievements" 
                            className={`nav-rail-item ${location.pathname === '/achievements' ? 'active' : ''}`}
                            data-tooltip="Achievements"
                            aria-current={location.pathname === '/achievements' ? 'page' : undefined}
                            aria-label="Achievements"
                        >
                            <Award size={20} />
                        </Link>
                    </div>
                )}

                {(user?.duck_balance ?? 0) > 0 && (
                    <div className={`nav-rail-item-container ${location.pathname === '/bit-shift' ? 'active' : ''}`}>
                        <div className="nav-rail-indicator" />
                        <Link 
                            to="/bit-shift" 
                            className={`nav-rail-item ${location.pathname === '/bit-shift' ? 'active' : ''}`}
                            data-tooltip="BitShift"
                            aria-current={location.pathname === '/bit-shift' ? 'page' : undefined}
                            aria-label="BitShift"
                        >
                            <RefreshCw size={20} />
                        </Link>
                    </div>
                )}

                {Math.abs(user?.packets ?? 0) > 0.00001 && (
                    <div className={`nav-rail-item-container ${location.pathname === '/shop' ? 'active' : ''}`}>
                        <div className="nav-rail-indicator" />
                        <Link 
                            to="/shop" 
                            className={`nav-rail-item ${location.pathname === '/shop' ? 'active' : ''}`}
                            data-tooltip="Reward Shop"
                            aria-current={location.pathname === '/shop' ? 'page' : undefined}
                            aria-label="Reward Shop"
                        >
                            <ShoppingCart size={20} />
                        </Link>
                    </div>
                )}

                {user?.has_activity && (
                    <div className={`nav-rail-item-container ${location.pathname === '/activity' ? 'active' : ''}`}>
                        <div className="nav-rail-indicator" />
                        <Link 
                            to="/activity" 
                            className={`nav-rail-item ${location.pathname === '/activity' ? 'active' : ''}`}
                            data-tooltip="Activity"
                            aria-current={location.pathname === '/activity' ? 'page' : undefined}
                            aria-label={activityUnreadCount > 0 ? `Activity, ${activityUnreadCount} unread` : 'Activity'}
                        >
                            <div className="nav-badge-container">
                                <History size={20} />
                                {activityUnreadCount > 0 && (
                                    <span className="nav-unread-badge">{activityUnreadCount}</span>
                                )}
                            </div>
                        </Link>
                    </div>
                )}

                <div className={`nav-rail-item-container ${location.pathname === '/profile' ? 'active' : ''}`}>
                    <div className="nav-rail-indicator" />
                    <Link 
                        to="/profile" 
                        className={`nav-rail-item ${location.pathname === '/profile' ? 'active' : ''}`}
                        data-tooltip="Profile"
                        aria-current={location.pathname === '/profile' ? 'page' : undefined}
                        aria-label="Profile"
                    >
                        <User size={20} />
                    </Link>
                </div>
            </div>

            <div className="nav-rail-bottom">
                {user?.role === 'admin' && (
                    <div className={`nav-rail-item-container ${location.pathname.startsWith('/admin') ? 'active' : ''}`}>
                        <div className="nav-rail-indicator" />
                        <Link 
                            to="/admin" 
                            className={`nav-rail-item ${location.pathname.startsWith('/admin') ? 'active' : ''}`}
                            data-tooltip="Admin Panel"
                            aria-current={current('/admin')}
                            aria-label="Admin Panel"
                        >
                            <Shield size={20} />
                        </Link>
                    </div>
                )}

                <div className={`nav-rail-item-container ${location.pathname === '/settings' ? 'active' : ''}`}>
                    <div className="nav-rail-indicator" />
                    <Link 
                        to="/settings" 
                        className={`nav-rail-item ${location.pathname === '/settings' ? 'active' : ''}`}
                        data-tooltip="Settings"
                        aria-current={location.pathname === '/settings' ? 'page' : undefined}
                        aria-label="Settings"
                    >
                        <Settings size={20} />
                    </Link>
                </div>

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

export default DesktopNavRail;
