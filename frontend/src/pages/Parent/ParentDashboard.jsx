import React, { useState, useEffect, useCallback, useMemo, useRef, useId } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, MoreVertical, User, Trophy, Bell, Activity, Zap, Clock, Star, BookOpen, Folder, Award, ChevronRight, AlertCircle, Plus, UserMinus } from 'lucide-react';
import toast from 'react-hot-toast';
import client from '../../api/client';
import { getErrorMessage } from '../../utils/apiError';
import { showConfirm } from '../../utils/confirm';
import { getApiUrl } from '../../utils/apiUrl';
import { parseServerDate } from '../../utils/formatters';

import DesktopNotice from '../../components/common/DesktopNotice';
import useModalA11y from '../../hooks/useModalA11y';
import './ParentDashboard.css';
import Skeleton from '../../components/common/Skeleton';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMediaQuery from '../../hooks/useMediaQuery';
import { setParentChildren } from '../../store/useParentChildrenStore';

const timeAgo = (isoString) => {
    if (!isoString) return null;
    const diff = Date.now() - parseServerDate(isoString).getTime();
    const mins = Math.floor(diff / 60000);
    const hours = Math.floor(mins / 60);
    const days = Math.floor(hours / 24);
    if (mins < 2) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    if (hours < 24) return `${hours}h ago`;
    return `${days}d ago`;
};

const isWithinHours = (isoString, hours) => {
    if (!isoString) return false;
    return Date.now() - parseServerDate(isoString).getTime() < hours * 3600000;
};

const ParentDashboard = () => {
    useDocumentTitle('Parent dashboard');
    const navigate = useNavigate();
    const isPhone = useMediaQuery('(max-width: 800px)');
    const [children, setChildren] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadFailed, setLoadFailed] = useState(false);
    const [openMenu, setOpenMenu] = useState(null);
    const [connectCode, setConnectCode] = useState('');
    const [connectError, setConnectError] = useState(null);
    const [isConnecting, setIsConnecting] = useState(false);
    const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
    const linkDialogRef = useRef(null);
    const linkTitleId = useId();

    const [childReports, setChildReports] = useState({});
    const [childHistories, setChildHistories] = useState({});
    const [reportsLoading, setReportsLoading] = useState(false);

    // `refreshFailure`: what to say when the re-read after a change fails. Without it, a failed load shows
    // the retry screen. Null when the list could not be read.
    const fetchChildren = useCallback(async (refreshFailure) => {
        try {
            const response = await client.get(`/api/parents/children?t=${new Date().getTime()}`);
            const list = response.data.data?.children || response.data.children || [];
            setChildren(list);
            setParentChildren(list);
            setLoadFailed(false);
            return list;
        } catch (err) {
            if (refreshFailure) {
                toast.error(refreshFailure);
            } else {
                toast.error(getErrorMessage(err, 'Failed to load children'));
                setLoadFailed(true);
            }
            return null;
        } finally {
            setIsLoading(false);
        }
    }, []);

    const fetchChildReports = useCallback(async (childList) => {
        if (!childList || childList.length === 0) return;
        setReportsLoading(true);
        try {
            const results = await Promise.all(
                childList.map(async (child) => {
                    try {
                        const [resReport, resHistory] = await Promise.all([
                            client.get(`/api/parents/student/${child.id}/report`),
                            client.get(`/api/parents/student/${child.id}/history`)
                        ]);
                        return {
                            id: child.id,
                            report: resReport.data.data,
                            history: resHistory.data.data
                        };
                    } catch (err) {
                        console.error(`Failed to load details for child ${child.id}:`, err);
                        return { id: child.id, report: null, history: null };
                    }
                })
            );
            const reportMap = {};
            const historyMap = {};
            results.forEach(({ id, report, history }) => {
                reportMap[id] = report;
                historyMap[id] = history;
            });
            setChildReports(reportMap);
            setChildHistories(historyMap);
        } finally {
            setReportsLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchChildren().then((list) => {
            if (list?.length) fetchChildReports(list);
        });
    }, [fetchChildren, fetchChildReports]);

    // Close the open child menu on a press anywhere outside it, or on Escape.
    useEffect(() => {
        if (openMenu === null) return undefined;
        const handleMouseDown = (e) => {
            if (!e.target.closest?.('.child-card-menu')) setOpenMenu(null);
        };
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') setOpenMenu(null);
        };
        document.addEventListener('mousedown', handleMouseDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleMouseDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [openMenu]);

    useModalA11y({ isOpen: isLinkModalOpen, onClose: () => setIsLinkModalOpen(false), containerRef: linkDialogRef });

    // ── Connect child ──────────────────────────────────────────────────────────
    // The change is made: show it, then re-read the list. A failed re-read must not look like a failed change.
    const applyChange = async (changed) => {
        setChildren(changed);
        setParentChildren(changed);
        const list = (await fetchChildren('Could not refresh the list.')) ?? changed;
        if (list.length > 0) fetchChildReports(list);
    };

    const handleConnectChild = async (e) => {
        e.preventDefault();
        setConnectError(null);
        setIsConnecting(true);
        try {
            const response = await client.post('/api/parents/connect/code', { code: connectCode });
            const { student, already_linked: alreadyLinked } = response?.data?.data || response?.data || {};
            
            setConnectCode('');
            setIsLinkModalOpen(false);
            toast.success(alreadyLinked ? 'Already linked' : 'Child linked');
            const isNew = student && !children.some((child) => child.id === student.id);
            await applyChange(isNew ? [...children, student] : children);
        } catch (err) {
            const msg = getErrorMessage(err, 'Failed to connect. Invalid code?');
            setConnectError(msg);
            toast.error(msg);
        } finally {
            setIsConnecting(false);
        }
    };

    const handleDisconnect = async (childId, childName) => {
        if (!await showConfirm(`Remove ${childName}?`, { title: 'Remove Child', destructive: true })) return;
        try {
            await client.post(`/api/parents/disconnect/${childId}`);
            
            toast.success('Child removed');
            await applyChange(children.filter((child) => child.id !== childId));
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to disconnect'));
        }
    };

    const mergedActivityFeed = useMemo(() => {
        const events = [];
        children.forEach((child) => {
            const history = childHistories[child.id];
            if (!history?.recent_events) return;

            history.recent_events.forEach((event) => {
                events.push({
                    ...event,
                    childName: child.nickname || child.username,
                    childId: child.id,
                    childAvatar: child.profile_picture_url
                });
            });
        });

        return events
            .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
            .slice(0, 10);
    }, [children, childHistories]);

    if (isLoading) {
        return (
            <div className="parent-dashboard parent-loading animate-page-entry p-2rem">
                <div className="parent-body">
                    <div className="parent-grid-layout">
                        <div className="glass-panel p-2rem h-400px">
                            <Skeleton height="32px" width="40%" className="mb-1-5rem" />
                            <Skeleton height="80px" className="mb-md" />
                            <Skeleton height="80px" className="mb-md" />
                            <Skeleton height="80px" />
                        </div>
                        <div className="d-flex flex-col gap-1-5rem">
                            <div className="glass-panel p-2rem h-200px">
                                <Skeleton height="24px" width="60%" className="mb-md" />
                                <Skeleton height="40px" />
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    if (children.length === 0 && loadFailed) {
        return (
            <div className="parent-dashboard animate-page-entry">
                <div className="parent-body parent-empty-body">
                    <div className="glass-panel parent-empty">
                        <section className="parent-empty__intro">
                            <AlertCircle size={32} aria-hidden="true" />
                            <h2 className="parent-empty__title">Failed to load children</h2>
                            <button
                                type="button"
                                className="btn-premium connect-submit-btn"
                                onClick={() => {
                                    setIsLoading(true);
                                    fetchChildren().then((list) => {
                                        if (list?.length) fetchChildReports(list);
                                    });
                                }}
                            >
                                Retry
                            </button>
                        </section>
                    </div>
                </div>
            </div>
        );
    }

    if (children.length === 0 && !isLoading) {
        return (
            <div className="parent-dashboard animate-page-entry">
                <div className="parent-body parent-empty-body">
                    <div className="glass-panel parent-empty">
                        {/* Intro + value proposition: stacks above the connect panel on narrow screens, sits beside it on wide ones. */}
                        <section className="parent-empty__intro" aria-labelledby="parent-empty-title">
                            <div className="parent-empty__emoji" aria-hidden="true">👋</div>
                            <h2 id="parent-empty-title" className="parent-empty__title">Welcome to the Parent Portal</h2>
                            <p className="parent-empty__lead">
                                Link your child's account to start tracking their progress.
                            </p>

                            <ul className="parent-empty__features">
                                <li className="parent-empty__feature">
                                    <span className="parent-empty__feature-icon" aria-hidden="true"><Activity size={18} /></span>
                                    <span>
                                        <strong>Activity at a glance</strong>
                                        <span className="parent-empty__feature-desc">See what they've been working on over the last 30 days.</span>
                                    </span>
                                </li>
                                <li className="parent-empty__feature">
                                    <span className="parent-empty__feature-icon" aria-hidden="true"><Trophy size={18} /></span>
                                    <span>
                                        <strong>Achievements &amp; challenges</strong>
                                        <span className="parent-empty__feature-desc">Celebrate milestones as they earn them.</span>
                                    </span>
                                </li>
                                <li className="parent-empty__feature">
                                    <span className="parent-empty__feature-icon" aria-hidden="true"><Folder size={18} /></span>
                                    <span>
                                        <strong>Projects &amp; teacher notes</strong>
                                        <span className="parent-empty__feature-desc">Browse their creations and feedback from class.</span>
                                    </span>
                                </li>
                            </ul>
                        </section>

                        <section className="parent-empty__connect" aria-labelledby="parent-empty-connect-title">
                            <h3 id="parent-empty-connect-title" className="parent-empty__connect-title">How to get a connection code</h3>
                            <ol className="parent-empty__steps">
                                <li>Ask your child to open the app and go to <strong>Settings</strong>.</li>
                                <li>They'll see a <strong>Pairing Code</strong> — have them share it with you.</li>
                                <li>Enter that code below to link their account.</li>
                            </ol>

                            <form onSubmit={handleConnectChild} className="connect-form">
                                <input
                                    type="text"
                                    placeholder="Enter code"
                                    value={connectCode}
                                    onChange={(e) => setConnectCode(e.target.value.toUpperCase())}
                                    maxLength={10}
                                    className="connect-input parent-empty__input"
                                    aria-label="Connection code"
                                    aria-invalid={connectError ? 'true' : undefined}
                                    aria-describedby={connectError ? 'parent-empty-connect-error' : undefined}
                                    // eslint-disable-next-line jsx-a11y/no-autofocus
                                    autoFocus={!isPhone}
                                />
                                <button
                                    type="submit"
                                    className="btn-premium connect-submit-btn"
                                    disabled={isConnecting || !connectCode.trim()}
                                >
                                    {isConnecting ? 'Linking...' : 'Link Child'}
                                </button>
                                {connectError && (
                                    <div id="parent-empty-connect-error" className="connect-error-msg">
                                        {connectError}
                                    </div>
                                )}
                            </form>
                        </section>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="parent-dashboard animate-page-entry">
            <div className="parent-body">
                

                <div className="dashboard-layout parent-dashboard-layout">
                    
                    <div className="left-column">
                        <section className="dashboard-panel dashboard-panel-styled">
                            <div className="panel-header-styled">
                                <div className="d-flex align-center gap-0-75rem">
                                    <Activity size={22} color="var(--primary-color)" />
                                    <h2 className="panel-title-text">Activity</h2>
                                </div>
                                <span className="panel-subtitle-text">30 Days</span>
                            </div>

                            {reportsLoading && Object.keys(childHistories).length === 0 ? (
                                <div className="d-flex flex-col gap-md">
                                    <Skeleton height="64px" borderRadius="12px" />
                                    <Skeleton height="64px" borderRadius="12px" />
                                    <Skeleton height="64px" borderRadius="12px" />
                                </div>
                            ) : mergedActivityFeed.length > 0 ? (
                                <div className="activity-timeline d-flex flex-col gap-sm" style={{ maxHeight: '400px', overflowY: 'auto', paddingRight: '0.5rem' }}>
                                    {mergedActivityFeed.map((event, idx) => {
                                        return (
                                            <div role="button" tabIndex={0} 
                                                key={idx} 
                                                className="timeline-item"
                                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => navigate(`/parent/report/${event.childId}`)}
                                                style={{
                                                    display: 'flex', 
                                                    gap: '0.75rem', 
                                                    alignItems: 'center', 
                                                    background: 'var(--bg-secondary)', 
                                                    padding: '0.6rem 0.75rem', 
                                                    borderRadius: '8px',
                                                    border: '1px solid var(--border-subtle)',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                <div className="pos-rel d-flex align-center">
                                                    {event.childAvatar && !event.childAvatar.includes('Default_pfp.jpg') ? (
                                                        <img
                                                            src={getApiUrl(event.childAvatar)}
                                                            alt={event.childName}
                                                            style={{ width: '24px', height: '24px', borderRadius: '50%', objectFit: 'cover' }}
                                                        />
                                                    ) : (
                                                        <div className="child-avatar-initials" style={{ width: '24px', height: '24px', margin: 0, fontSize: '0.7rem' }}>
                                                            <User size={14} />
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="flex-1 min-w-0" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                                                    <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: '0.85rem' }}>
                                                        <span className="fw-bold text-primary">{event.childName}</span>
                                                        <span className="text-secondary" style={{ marginLeft: '6px' }}>{event.label}</span>
                                                    </div>
                                                    <span className="text-xs text-muted" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                                                        {timeAgo(event.timestamp)}
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="d-flex flex-col gap-1-25rem">
                                    {children.map((child) => {
                                        const history = childHistories[child.id];
                                        const historyUnknown = !history;
                                        const hasAnyActivityEver = !historyUnknown && (history.has_any_activity_ever ?? true);
                                        const displayName = child.nickname || child.username;

                                        return (
                                            <div role="button" tabIndex={0} className="activity-empty-card"
                                                key={child.id}
                                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => navigate(`/parent/report/${child.id}`)}
                                                style={{ 
                                                    padding: '1.5rem', 
                                                    background: hasAnyActivityEver ? 'rgba(245,158,11,0.03)' : 'rgba(15,118,110,0.03)', 
                                                    border: hasAnyActivityEver ? '1px dashed #f59e0b' : '1px dashed var(--primary-color)', 
                                                    borderRadius: '12px',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                <div className="d-flex gap-md align-start">
                                                    <span className="text-1-75rem">{historyUnknown ? '⚠️' : hasAnyActivityEver ? '☕' : '👋'}</span>
                                                    <div>
                                                        <h4 style={{ margin: '0 0 0.35rem 0', color: hasAnyActivityEver ? '#b45309' : 'var(--primary-color)', fontSize: '1rem' }}>
                                                            {historyUnknown ? displayName : hasAnyActivityEver ? `${displayName} inactive` : `Welcome!`}
                                                        </h4>
                                                        <p className="m-0 text-xs text-secondary lh-1-5">
                                                            {historyUnknown
                                                                ? 'Could not load activity.'
                                                                : hasAnyActivityEver
                                                                    ? `No activity in 30 days. Encourage them to play or build!`
                                                                    : `Encourage ${displayName} to start coding and earn Ducks!`
                                                            }
                                                        </p>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </section>
                    </div>

                    <div className="right-column d-flex flex-col gap-1-5rem">
                        
                        <section className="dashboard-panel dashboard-panel-styled-small">
                            <div className="panel-header-styled-small">
                                <h3 className="panel-title-small">
                                    Family
                                </h3>
                                <button 
                                    onClick={() => { setConnectError(null); setIsLinkModalOpen(true); }}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        width: '44px',
                                        height: '44px',
                                        borderRadius: '50%',
                                        background: 'rgba(99, 102, 241, 0.1)',
                                        color: '#6366f1',
                                        border: '1px solid rgba(99, 102, 241, 0.2)',
                                        cursor: 'pointer',
                                        transition: 'background 0.2s, transform 0.2s'
                                    }}
                                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(99, 102, 241, 0.2)'}
                                    onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(99, 102, 241, 0.1)'}
                                    title="Link another child"
                                >
                                    <Plus size={16} />
                                </button>
                            </div>
                            <div className="d-flex flex-col gap-md">
                                {children.map((child) => {
                                    const report = childReports[child.id];
                                    const isActive = report?.last_activity_time && isWithinHours(report.last_activity_time, 2);
                                    const displayName = child.nickname || child.username;

                                    return (
                                        <div role="button" tabIndex={0} className="child-row"
                                            key={child.id} 
                                            // Only the card itself opens the report: Enter/Space on the options button inside it must reach that button.
                                            onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => navigate(`/parent/report/${child.id}`)}
                                            style={{ 
                                                display: 'flex', 
                                                alignItems: 'center', 
                                                justifyContent: 'space-between',
                                                padding: '0.75rem 1rem',
                                                background: 'var(--bg-secondary)',
                                                borderRadius: '12px',
                                                border: '1px solid var(--border-subtle)',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            <div className="d-flex gap-0-75rem align-center">
                                                <div className="pos-rel">
                                                    {child.profile_picture_url && !child.profile_picture_url.includes('Default_pfp.jpg') ? (
                                                        <img
                                                            src={getApiUrl(child.profile_picture_url)}
                                                            alt={child.username}
                                                            style={{ width: '32px', height: '32px', borderRadius: '50%', objectFit: 'cover' }}
                                                        />
                                                    ) : (
                                                        <div className="child-avatar-initials" style={{ width: '32px', height: '32px', margin: 0, fontSize: '0.75rem' }}>
                                                            <User size={14} />
                                                        </div>
                                                    )}
                                                    <span className={`activity-dot ${isActive ? 'activity-dot--active' : 'activity-dot--idle'} status-dot-small`} aria-hidden="true" />
                                                    {/* Said only once known: a report that failed to load proves nothing */}
                                                    {report && <span className="sr-only">{isActive ? 'Active recently' : 'Not active recently'}</span>}
                                                </div>
                                                <div>
                                                    <div className="text-0-85rem fw-bold text-primary">{displayName}</div>
                                                    {child.username && <div className="text-xs text-muted">@{child.username}</div>}
                                                </div>
                                            </div>

                                            {/* Options Menu Only (No Duck Balance) */}
                                            {/* Keeps clicks inside the menu from also opening the child's report card. */}
                                            <div role="presentation" className="d-flex align-center" onClick={(e) => e.stopPropagation()}>
                                                <div className="child-card-menu pos-rel top-auto right-auto">
                                                    <button
                                                        type="button"
                                                        className="menu-btn"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            e.preventDefault();
                                                            setOpenMenu(openMenu === child.id ? null : child.id);
                                                        }}
                                                        title={`Options for ${displayName}`}
                                                        aria-label={`Options for ${displayName}`}
                                                        aria-expanded={openMenu === child.id}
                                                    >
                                                        <MoreVertical size={16} />
                                                    </button>
                                                    {openMenu === child.id && (
                                                        <div className="child-menu-dropdown">
                                                            <button
                                                                className="menu-item disconnect"
                                                                onClick={() => {
                                                                    setOpenMenu(null);
                                                                    handleDisconnect(child.id, displayName);
                                                                }}
                                                            >
                                                                Remove Child
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                            {isPhone && <ChevronRight size={18} aria-hidden="true" className="child-row-chevron" />}
                                        </div>
                                    );
                                })}
                            </div>
                        </section>
                    </div>
                </div>
            </div>

            {isLinkModalOpen && (
                <div role="presentation"
                    style={{
                        position: 'fixed',
                        inset: 0,
                        background: 'rgba(15, 23, 42, 0.6)',
                        backdropFilter: 'blur(4px)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 1000,
                        animation: 'fadeIn 0.25s ease'
                    }}
                    onClick={(e) => { if (e.target === e.currentTarget) setIsLinkModalOpen(false); }}
                >
                    <div ref={linkDialogRef} role="dialog" aria-modal="true" aria-labelledby={linkTitleId} tabIndex={-1}
                        className="glass-panel link-dialog"
                        style={{
                            width: '90%',
                            maxWidth: '400px',
                            padding: '2rem',
                            background: 'var(--bg-primary)',
                            borderRadius: '16px',
                            boxShadow: 'var(--shadow-xl)',
                            position: 'relative'
                        }}
                    >
                        <h3 id={linkTitleId} style={{ fontSize: '1.2rem', margin: '0 0 0.5rem 0', fontWeight: '700' }}>Link Another Child</h3>
                        <p className="link-dialog-hint" style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '0 0 1.25rem 0', lineHeight: 1.4 }}>
                            Enter the 6-character connection code to link another student.
                        </p>
                        <form onSubmit={handleConnectChild} className="connect-form d-flex flex-col gap-md">
                            <input
                                type="text"
                                placeholder="CODE"
                                value={connectCode}
                                onChange={(e) => setConnectCode(e.target.value.toUpperCase())}
                                maxLength={10}
                                className="connect-input"
                                style={{ padding: '0.75rem', fontSize: '1.1rem', textAlign: 'center', letterSpacing: '2px', textTransform: 'uppercase' }}
                                
                            />
                            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                                <button
                                    type="button"
                                    className="btn-secondary"
                                    onClick={() => setIsLinkModalOpen(false)}
                                    style={{ flex: 1, justifyContent: 'center', fontSize: '0.85rem' }}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="btn-premium"
                                    disabled={isConnecting || !connectCode.trim()}
                                    style={{ flex: 1, justifyContent: 'center', fontSize: '0.85rem' }}
                                >
                                    {isConnecting ? 'Linking...' : 'Link Child'}
                                </button>
                            </div>
                            {connectError && (
                                <div className="connect-error-msg" style={{ fontSize: '0.75rem', color: 'var(--error-color)', textAlign: 'center', marginTop: '0.25rem' }}>
                                    {connectError}
                                </div>
                            )}
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ParentDashboard;
