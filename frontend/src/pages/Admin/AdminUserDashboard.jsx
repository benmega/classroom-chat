import React, { useState, useEffect } from 'react';
import { Link, useParams, useNavigate, useLocation } from 'react-router-dom';
import {
    ChevronLeft, Shield, Check, Trash2,
    Save, Key, Plus, Copy, Eye, EyeOff, Activity, ExternalLink,
    Volume2, VolumeX, Gamepad2, Globe, Sparkles, ShieldAlert,
    Coins, Award, QrCode, Box
} from 'lucide-react';
import SmartImage from '../../components/common/SmartImage';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import Skeleton, { SkeletonGroup } from '../../components/common/Skeleton';
import Modal from '../../components/common/Modal';
import { getApiUrl } from '../../utils/apiUrl';
import { formatRelativeTime } from '../../utils/formatters';
import { PRONOUN_OPTIONS } from '../../utils/pronouns';
import './AdminUserDashboard.css';
import { useAdminUserDashboard } from '../../hooks/useAdminUserDashboard';
import { listStudentAttempts } from '../../api/quizzes';
import { ALIGNED_NODES } from '../../constants/courseProgress';

import codecombatLogo from '../../assets/codecombat-logo.png';
import ozariaLogo from '../../assets/ozaria-logo.png';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMediaQuery from '../../hooks/useMediaQuery';
import ConnectionQr from '../../components/admin/ConnectionQr';

const TRACKS = [
    { id: 'cs', label: 'Computer Science', short: 'CS', type: 'image', logo: codecombatLogo, desc: 'Core Programming & Algorithms' },
    { id: 'ozaria', label: 'Ozaria', short: 'Ozaria', type: 'image', logo: ozariaLogo, desc: 'Adventure Story & Code' },
    { id: 'gd', label: 'Game Development', short: 'GD', type: 'icon', icon: Gamepad2, desc: 'Game Mechanics & Design' },
    { id: 'wd', label: 'Web Development', short: 'WD', type: 'icon', icon: Globe, desc: 'HTML, CSS & Web Apps' },
    { id: '3d', label: '3D Modeling', short: '3D', type: 'icon', icon: Box, desc: '3D Modeling & Printing' }
];

const PERKS = [
    { field: 'has_chat_font', title: 'Chat Font', desc: 'Customizes chat font style' },
    { field: 'has_animated_border', title: 'Animated Border', desc: 'Animated avatar border' },
    { field: 'has_auto_bitshift', title: 'Auto-Bitshift Powerup', desc: 'Automatic hacking mini-game perk' },
    { field: 'has_auto_claimer', title: 'Auto Claim', desc: 'Bookmarklet that claims levels' },
    { field: 'has_double_duck', title: '2x Duck Earnings', desc: 'Doubles duck yield from tasks' },
    { field: 'has_custom_wallpaper', title: 'Custom Wallpaper', desc: 'Unlock custom dashboard backgrounds' }
];

const formFromUser = (user) => ({
    username: user.username || '',
    nickname: user.nickname || '',
    pronouns: user.pronouns || '',
    active_track: user.active_track || 'cs',
    role: user.role || 'student',
    bio: user.bio || '',
    email: user.email || '',
    can_chat: user.can_chat ?? true,
    // The API reports admins through `role`; it has no is_admin field.
    is_admin: user.role === 'admin',
    is_approved: !!user.is_approved
});

const AdminUserDashboard = () => {
    useDocumentTitle('User · Admin');
    const isPhone = useMediaQuery('(max-width: 800px)');
    const { userId } = useParams();
    const navigate = useNavigate();
    // The list the user was opened from: its query string holds the role tab, and usersList
    // the search, filters, sort and page.
    const { usersSearch, usersList } = useLocation().state || {};
    const usersPath = `/admin/users${usersSearch || ''}`;
    const usersOptions = usersList ? { state: { usersList } } : undefined;
    const goToUsers = () => (usersOptions ? navigate(usersPath, usersOptions) : navigate(usersPath));

    const {
        user, isLoading, formLoading, parentChildren, connectionCode, allUsers, allUsersFailed,
        showNewPassword, setShowNewPassword, showConfirmPassword, setShowConfirmPassword,
        childSearchQuery, setChildSearchQuery, studentParents, parentSearchQuery, setParentSearchQuery,
        templates, selectedTemplateName, setSelectedTemplateName, templatesSaving,
        passChapterLoading, selectedChapterId, setSelectedChapterId, passPreview, setPassPreview,
        handlePassChapterPreview, handlePassChapterConfirm, handleAdjustDucks,
        handleAdjustPackets, handleResetPassword, handleRemoveUser,
        handleApproveUser, handleRejectUser, handleToggleChildLink, handleToggleParentLink,
        handleAssignProjectSubmit, handleUpdateUser, handleTogglePerk, handleGenerateManualCertificate
    } = useAdminUserDashboard(userId, usersPath, usersOptions);

    const [editForm, setEditForm] = useState({
        username: '',
        nickname: '',
        pronouns: '',
        active_track: 'cs',
        role: 'student',
        bio: '',
        email: '',
        can_chat: true,
        is_admin: false,
        is_approved: true
    });

    const [duckAmountInput, setDuckAmountInput] = useState('');
    const [chosenTab, setActiveTab] = useState(null);
    const [selectedCertCourse, setSelectedCertCourse] = useState('cs-1');
    const [showAssignProjectModal, setShowAssignProjectModal] = useState(false);
    const [showAwardCertificateModal, setShowAwardCertificateModal] = useState(false);
    const [showPassChapterModal, setShowPassChapterModal] = useState(false);
    const [testAttempts, setTestAttempts] = useState([]);
    const [testsFailed, setTestsFailed] = useState(false);
    // Bumped by Retry to load the attempts again
    const [testsReload, setTestsReload] = useState(0);

    const isStudent = user?.role === 'student';
    // The Standard tab only holds student panels, so other roles open on Account
    const activeTab = chosenTab ?? (isStudent ? 'standard' : 'account');
    useEffect(() => {
        if (!isStudent) return undefined;
        let cancelled = false;
        setTestsFailed(false);
        listStudentAttempts(userId)
            .then((data) => {
                if (!cancelled) setTestAttempts(data?.attempts || []);
            })
            .catch(() => {
                if (cancelled) return;
                setTestAttempts([]);
                setTestsFailed(true);
            });
        return () => {
            cancelled = true;
        };
    }, [isStudent, userId, testsReload]);

    // The form follows the user being viewed and the saved profile, not every refetch,
    // so edits that are not saved yet survive an action on another tab.
    useEffect(() => {
        if (user) {
            setEditForm(formFromUser(user));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id]);

    useEffect(() => {
        if (user) {
            setEditForm(prev => ({ ...prev, is_approved: !!user.is_approved }));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.is_approved]);

    if (isLoading) {
        return (
            <div className="compact-dashboard">
                <AdminPageHeader title="Loading User..." />
                <SkeletonGroup label="Loading user…">
                    <Skeleton height="50px" />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginTop: '1rem' }}>
                        <Skeleton height="300px" />
                        <Skeleton height="300px" />
                        <Skeleton height="300px" />
                    </div>
                </SkeletonGroup>
            </div>
        );
    }

    if (!user) return null;



    const handleToggleChat = async () => {
        const previous = editForm.can_chat;
        const nextState = !previous;
        setEditForm(prev => ({ ...prev, can_chat: nextState }));
        const saved = await handleUpdateUser({ can_chat: nextState });
        if (!saved) setEditForm(prev => ({ ...prev, can_chat: previous }));
    };

    const handleSaveProfile = async () => {
        const saved = await handleUpdateUser(editForm);
        if (saved) setEditForm(formFromUser(saved));
    };

    const handlePresetDuck = (amount) => {
        setDuckAmountInput(String(amount));
    };

    const formatBaseTen = (val) => {
        if (val == null) return '0';
        const num = Number(val);
        if (isNaN(num)) return '0';
        return num.toLocaleString(undefined, { maximumFractionDigits: 2 });
    };

    const formatDecimal = (val) => {
        if (val == null) return '0.0000';
        return Number(val || 0).toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 4 });
    };

    const getTrackIdFromCourseSlug = (slug) => {
        if (!slug) return null;
        const prefix = slug.split('-')[0];
        if (prefix === 'cs') return 'cs';
        if (prefix === 'gd') return 'gd';
        if (prefix === 'wd') return 'wd';
        if (prefix === 'oz') return 'ozaria';
        if (prefix === '3d') return '3d';
        return null;
    };

    const isAdminUser = user.role === 'admin';
    const recentTrackId = getTrackIdFromCourseSlug(user.most_recently_completed_challenge_course);
    const recentTrack = TRACKS.find(t => t.id === recentTrackId);
    const RecentTrackIcon = recentTrack?.icon;
    const recentCourseNode = ALIGNED_NODES.find(n => n.id === user.most_recently_completed_challenge_course);
    const recentCourseTitle = recentCourseNode ? recentCourseNode.title : recentTrack?.label;

    return (
        <div className="compact-dashboard admin-user-redesign">
            {/* Banner for Pending Users */}
            {!user.is_approved && !isAdminUser && (
                <div className="compact-banner warning-banner">
                    <div className="banner-info">
                        <ShieldAlert size={18} />
                        <span>Account Pending Approval</span>
                    </div>
                    <div className="banner-actions">
                        <button onClick={handleApproveUser} disabled={formLoading} className="btn-compact action-green">Approve Account</button>
                        <button onClick={handleRejectUser} disabled={formLoading} className="btn-compact danger">Reject</button>
                    </div>
                </div>
            )}

            <div className="user-hero-bar">
                <button type="button" className="btn-icon small hero-back" onClick={goToUsers} title="Back to Users" aria-label="Back to users">
                    <ChevronLeft size={18} aria-hidden="true" />
                </button>
                <SmartImage
                    src={user.profile_picture ? getApiUrl(`/user/profile_pictures/${user.profile_picture}`) : ''}
                    alt={user.username}
                    className="hero-avatar"
                    fallbackType="avatar"
                />
                <div className="hero-user-details">
                    <div className="hero-name-row">
                        <h2 className="hero-name">{user.nickname || user.username}</h2>
                        <span className="hero-handle">@{user.username}</span>
                        <Link to={`/profile/${user.slug}`} className="hero-profile-link" title="View Public Profile" aria-label="View public profile (opens in a new tab)" target="_blank">
                            <ExternalLink size={13} aria-hidden="true" />
                        </Link>
                    </div>
                    <div className="hero-meta-badges">
                        <span className={`status-pill ${user.is_online ? 'online' : 'offline'}`}>
                            <span className="status-dot"></span>
                            {user.is_online ? 'Online Now' : user.last_activity_time ? `Last active ${formatRelativeTime(user.last_activity_time)}` : 'Offline'}
                        </span>
                        {user.role === 'student' && recentTrack && (
                            <span className="course-badge" title={`Most Recently Completed: ${recentCourseTitle}`}>
                                {recentTrack.type === 'image' ? (
                                    <img src={recentTrack.logo} alt="" className="course-badge-logo" />
                                ) : (
                                    <RecentTrackIcon size={12} />
                                )}
                                {recentCourseTitle}
                            </span>
                        )}
                        {user.current_activity && (
                            <span className="activity-pill truncate" title={user.current_activity}>
                                <Activity size={12} /> {user.current_activity}
                            </span>
                        )}
                    </div>
                </div>

                <div className="hero-right-actions">
                    {user.role === 'student' && (
                        <button
                            type="button"
                            className={`btn-compact chat-toggle-btn ${editForm.can_chat ? 'enabled' : 'disabled'}`}
                            onClick={handleToggleChat}
                            disabled={formLoading}
                            title={editForm.can_chat ? "Click to mute student chat" : "Click to enable student chat"}
                        >
                            {editForm.can_chat ? <Volume2 size={15} /> : <VolumeX size={15} />}
                            <span>{editForm.can_chat ? 'Chat Enabled' : 'Student Muted'}</span>
                        </button>
                    )}
                    <button
                        className="btn-compact action-green save-hero-btn"
                        onClick={handleSaveProfile}
                        disabled={formLoading}
                    >
                        <Save size={14} /> Save Profile
                    </button>
                </div>
            </div>

            <div className="admin-tabs">
                <button 
                    type="button"
                    className={`admin-tab ${activeTab === 'standard' ? 'active' : ''}`}
                    aria-pressed={activeTab === 'standard'}
                    onClick={() => setActiveTab('standard')}
                >
                    {isPhone ? <>Standard<span className="sr-only"> Operations</span></> : 'Standard Operations'}
                </button>
                <button 
                    type="button"
                    className={`admin-tab ${activeTab === 'account' ? 'active' : ''}`}
                    aria-pressed={activeTab === 'account'}
                    onClick={() => setActiveTab('account')}
                >
                    {isPhone ? <>Account<span className="sr-only"> & Connections</span></> : 'Account & Connections'}
                </button>
                <button 
                    type="button"
                    className={`admin-tab ${activeTab === 'sensitive' ? 'active' : ''}`}
                    aria-pressed={activeTab === 'sensitive'}
                    onClick={() => setActiveTab('sensitive')}
                >
                    {isPhone ? <>Sensitive<span className="sr-only"> Actions</span></> : 'Sensitive Actions'}
                </button>
            </div>

            {activeTab === 'standard' && (
                <>
                {user.role === 'student' && (
                    <div className="admin-section section-grid-inline economy-grid">

                        <div className="economy-left-stack">
                            <div className="compact-panel quick-actions-panel">
                                <div className="panel-head">Course Actions</div>
                                <div className="quick-actions-list">
                                    <button type="button" className="quick-action-link" onClick={() => setShowAssignProjectModal(true)}>
                                        <Plus size={14} /> Assign Project
                                    </button>
                                    <button type="button" className="quick-action-link" onClick={() => setShowPassChapterModal(true)}>
                                        <Check size={14} /> Pass Chapter
                                    </button>
                                    <button type="button" className="quick-action-link" onClick={() => setShowAwardCertificateModal(true)}>
                                        <Award size={14} /> Award Certificate
                                    </button>
                                </div>
                            </div>

                            <div className="compact-panel economy-panel">
                                <div className="panel-head">Balances & Locker</div>
                                <form onSubmit={(e) => handleAdjustDucks(e, () => setDuckAmountInput(''))} className="economy-row-card">
                                    <div className="econ-header">
                                        <span className="econ-label">🦆 Ducks</span>
                                        <span className="econ-balance">{formatBaseTen(user.duck_balance)}</span>
                                    </div>
                                    <input type="hidden" name="username" value={user.username} />
                                    <div className="econ-preset-pills">
                                        <button type="button" className="preset-pill" onClick={() => handlePresetDuck(1)}>+1</button>
                                        <button type="button" className="preset-pill neg" onClick={() => handlePresetDuck(-1)}>-1</button>
                                    </div>
                                    <input
                                        type="number"
                                        name="amount"
                                        step="1"
                                        aria-label="Duck adjustment amount"
                                        placeholder="Amount (+/-)"
                                        required
                                        value={duckAmountInput}
                                        onChange={(e) => setDuckAmountInput(e.target.value)}
                                        className="inline-input"
                                    />
                                    <button type="submit" className="btn-compact action-green" disabled={formLoading}>
                                        <Check size={14} /> Adjust
                                    </button>
                                </form>

                                <form onSubmit={handleAdjustPackets} className="economy-row-card">
                                    <div className="econ-header">
                                        <span className="econ-label">📦 Packets</span>
                                        <span className="econ-balance">{formatDecimal(user.packets)}</span>
                                    </div>
                                    <input type="hidden" name="username" value={user.username} />
                                    <input type="number" name="amount" step="any" aria-label="Packet adjustment amount" placeholder="Amount (+/-)" required className="inline-input" />
                                    <button type="submit" className="btn-compact action-green" disabled={formLoading}>
                                        <Check size={14} /> Adjust
                                    </button>
                                </form>
                            </div>
                        </div>

                        <div className="compact-panel perks-panel">
                            <div className="panel-head">Student Perks Matrix</div>
                            <div className="perks-list">
                                {PERKS.map(({ field, title, desc }) => (
                                    <button key={field} type="button" className={`perk-list-item ${user[field] ? 'on' : 'off'}`} aria-pressed={!!user[field]} onClick={() => handleTogglePerk(field, title)}>
                                        <span className="perk-title">{title}</span>
                                        {/* For sighted users; screen readers have aria-pressed */}
                                        <span className="perk-state" aria-hidden="true">{user[field] ? 'On' : 'Off'}</span>
                                        <span className="perk-desc">{desc}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                )}

                {user.role === 'student' && testsFailed && (
                    <div className="admin-section section-grid-inline">
                        <div className="compact-panel full-width">
                            <div className="panel-head">Tests</div>
                            <p role="alert">Could not load tests.</p>
                            <button type="button" className="btn-compact action-neutral" onClick={() => setTestsReload(n => n + 1)}>Retry</button>
                        </div>
                    </div>
                )}

                {user.role === 'student' && testAttempts.length > 0 && (
                    <div className="admin-section section-grid-inline">
                        <div className="compact-panel full-width">
                            <div className="panel-head">Tests</div>
                            <table className="admin-user-tests-table" aria-label="Tests">
                                <thead>
                                    <tr>
                                        <th>Test</th>
                                        <th>Date</th>
                                        <th>Score</th>
                                        <th>%</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {testAttempts.map((attempt) => {
                                        const submitted = attempt.status === 'submitted';
                                        const date = new Date(submitted ? attempt.submitted_at : attempt.started_at);
                                        return (
                                            <tr key={attempt.id}>
                                                <td>
                                                    <Link className="admin-user-tests-link" to={`/admin/tests/results/${attempt.id}`}>
                                                        {attempt.quiz?.title}
                                                    </Link>
                                                </td>
                                                <td>{Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString()}</td>
                                                <td>{submitted ? `${attempt.correct}/${attempt.total}` : ''}</td>
                                                <td>{submitted ? `${attempt.score_percent}%` : 'In progress'}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                
                </>
            )}

            {activeTab === 'account' && (
                <>
                <div className="admin-section section-grid-inline">
                    <h3 className="section-title"><Shield size={18} /> Identity & Connections</h3>
                    <div className="compact-panel">
                        <div className="panel-head">Account Identity</div>
                        <div className="dense-form">
                            <div className="dense-group">
                                <label htmlFor="input-nickname">Nickname</label>
                                <input id="input-nickname" type="text" value={editForm.nickname} onChange={(e) => setEditForm({ ...editForm, nickname: e.target.value })} />
                            </div>
                            {isStudent && (
                                <div className="dense-group">
                                    <label htmlFor="input-pronouns">Pronouns</label>
                                    <select id="input-pronouns" value={editForm.pronouns} onChange={(e) => setEditForm({ ...editForm, pronouns: e.target.value })}>
                                        <option value="">Not set</option>
                                        {PRONOUN_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}
                                    </select>
                                </div>
                            )}
                            <div className="dense-group">
                                <label htmlFor="input-username">Username</label>
                                <input id="input-username" type="text" value={editForm.username} onChange={(e) => setEditForm({ ...editForm, username: e.target.value.toLowerCase() })} />
                            </div>
                            <div className="dense-group">
                                <label htmlFor="input-email">Email</label>
                                <input id="input-email" type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
                            </div>
                            <div className="dense-group">
                                <label htmlFor="input-role">Role</label>
                                <select id="input-role" value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}>
                                    <option value="student">Student</option>
                                    <option value="parent">Parent</option>
                                    <option value="observer">Observer</option>
                                    {!['student', 'parent', 'observer'].includes(editForm.role) && (
                                        <option value={editForm.role} disabled>{editForm.role === 'admin' ? 'Administrator' : editForm.role}</option>
                                    )}
                                </select>
                            </div>
                        </div>
                    </div>

                    {(user.role === 'parent' || user.role === 'student') && (
                        <div className="compact-panel">
                            <div className="panel-head">Connections</div>
                            <div className="dense-links">
                                <input
                                    type="text"
                                    aria-label={user.role === 'parent' ? "Search students to link" : "Search parents to link"}
                                    placeholder={user.role === 'parent' ? "Find students to link..." : "Find parents to link..."}
                                    value={user.role === 'parent' ? childSearchQuery : parentSearchQuery}
                                    onChange={(e) => user.role === 'parent' ? setChildSearchQuery(e.target.value) : setParentSearchQuery(e.target.value)}
                                    className="inline-input full mb-xs"
                                />
                                <div className="link-list">
                                    {(() => {
                                        const query = (user.role === 'parent' ? childSearchQuery : parentSearchQuery).toLowerCase();
                                        const targets = allUsers.filter(u => u.role === (user.role === 'parent' ? 'student' : 'parent'));
                                        const filtered = targets.filter(t => t.username.toLowerCase().includes(query) || (t.nickname && t.nickname.toLowerCase().includes(query)));
                                        const linkedIds = new Set((user.role === 'parent' ? parentChildren : studentParents).map(c => c.id));

                                        if (filtered.length === 0) {
                                            return <div className="link-empty">{allUsersFailed ? 'Accounts failed to load' : 'No accounts match query'}</div>;
                                        }

                                        return filtered.map(t => {
                                            const isLinked = linkedIds.has(t.id);
                                            return (
                                                <div key={t.id} className="link-item">
                                                    <span className="link-name truncate">{t.nickname || t.username} (@{t.username})</span>
                                                    <button
                                                        type="button"
                                                        className={`btn-compact ${isLinked ? 'danger' : 'action-neutral'} xs`}
                                                        onClick={() => user.role === 'parent' ? handleToggleChildLink(t.id, isLinked) : handleToggleParentLink(t.id, isLinked)}
                                                        aria-label={`${isLinked ? 'Unlink' : 'Link'} ${t.nickname || t.username} (@${t.username})`}
                                                    >
                                                        {isLinked ? 'Unlink' : 'Link'}
                                                    </button>
                                                </div>
                                            );
                                        });
                                    })()}
                                </div>
                                {user.role === 'student' && connectionCode && (
                                    <div className="qr-tiny-box mt-sm">
                                        <span className="qr-tiny-lbl">Parent QR Code: <strong>{connectionCode}</strong></span>
                                        <button type="button" className="btn-icon small" onClick={() => window.print()} title="Print QR Connection Card" aria-label="Print connection card">
                                            <Copy size={14} aria-hidden="true" />
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                
                </>
            )}

            {activeTab === 'sensitive' && (
                <>
                <div className="admin-section admin-danger-section section-grid-inline">
                    <h3 className="section-title text-danger"><ShieldAlert size={18} /> Administration & Security</h3>
                    <div className="compact-panel">
                        <div className="panel-head">Access & Privileges</div>
                        <div className="dense-toggles">
                            <label className="dense-toggle">
                                <input type="checkbox" checked={editForm.can_chat} onChange={(e) => setEditForm({ ...editForm, can_chat: e.target.checked })} />
                                Chat Access Enabled
                            </label>
                            <label className="dense-toggle">
                                <input type="checkbox" checked={editForm.is_admin} onChange={(e) => setEditForm({ ...editForm, is_admin: e.target.checked })} />
                                System Administrator
                            </label>
                            <label className="dense-toggle">
                                <input type="checkbox" checked={editForm.is_approved} onChange={(e) => setEditForm({ ...editForm, is_approved: e.target.checked })} />
                                Account Approved
                            </label>
                        </div>
                    </div>

                    <div className="compact-panel">
                        <div className="panel-head">Account Security</div>
                        <form onSubmit={handleResetPassword} className="dense-form-group-stack">
                            <div className="inline-lbl">Reset Password</div>
                            <div className="pwd-row">
                                <input type={showNewPassword ? "text" : "password"} name="new_password" aria-label="New password" placeholder="New Password" required className="inline-input full" />
                                <button type="button" className="btn-icon small" onClick={() => setShowNewPassword(!showNewPassword)} aria-label="Show new password" aria-pressed={showNewPassword}>
                                    {showNewPassword ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                                </button>
                            </div>
                            <div className="pwd-row mt-xs">
                                <input type={showConfirmPassword ? "text" : "password"} name="confirm_password" aria-label="Confirm password" placeholder="Confirm Password" required className="inline-input full" />
                                <button type="button" className="btn-icon small" onClick={() => setShowConfirmPassword(!showConfirmPassword)} aria-label="Show confirm password" aria-pressed={showConfirmPassword}>
                                    {showConfirmPassword ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                                </button>
                            </div>
                            <button type="submit" className="btn-compact action-neutral w-full mt-xs" disabled={formLoading}>Reset Password</button>
                        </form>
                    </div>

                    {!isAdminUser && (
                        <div className="compact-panel danger-box">
                            <div className="panel-head">Danger Zone</div>
                            <p style={{ fontSize: '0.8rem', color: '#b91c1c', marginBottom: '0.75rem', fontWeight: 600 }}>This action is permanent and cannot be undone.</p>
                            <button onClick={handleRemoveUser} className="btn-compact danger w-full">
                                <Trash2 size={15} /> Delete Account
                            </button>
                        </div>
                    )}
                </div>
                </>
            )}

            {user.role === 'student' && connectionCode && (
                <div className="print-only">
                    <h2>{user.nickname || user.username}</h2>
                    <div>@{user.username}</div>
                    <ConnectionQr code={connectionCode} alt="QR" width="200" height="200" />
                    <div>Connection Code: {connectionCode}</div>
                </div>
            )}

            <Modal isOpen={showAssignProjectModal} onClose={() => setShowAssignProjectModal(false)} title="Assign Project">
                <form onSubmit={(e) => {
                    handleAssignProjectSubmit(e);
                    setShowAssignProjectModal(false);
                }} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <select
                        aria-label="Project template"
                        value={selectedTemplateName}
                        onChange={(e) => setSelectedTemplateName(e.target.value)}
                        required
                        className="inline-select"
                        style={{ width: '100%', padding: '8px' }}
                    >
                        <option value="">Select Project Template...</option>
                        {Object.keys(templates).map(name => <option key={name} value={name}>{name}</option>)}
                    </select>
                    <button type="submit" className="btn-compact primary" disabled={templatesSaving || !selectedTemplateName} style={{ justifyContent: 'center', padding: '10px' }}>
                        <Plus size={14} /> Assign Project
                    </button>
                </form>
            </Modal>

            <Modal isOpen={showAwardCertificateModal} onClose={() => setShowAwardCertificateModal(false)} title="Award Certificate">
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <select
                        aria-label="Certificate course"
                        value={selectedCertCourse}
                        onChange={(e) => setSelectedCertCourse(e.target.value)}
                        className="inline-select"
                        style={{ width: '100%', padding: '8px' }}
                    >
                        <option value="cs-1">CS1 - Computer Science 1</option>
                        <option value="cs-2">CS2 - Computer Science 2</option>
                        <option value="cs-3">CS3 - Computer Science 3</option>
                        <option value="cs-4">CS4 - Computer Science 4</option>
                        <option value="cs-5">CS5 - Computer Science 5</option>
                        <option value="cs-6">CS6 - Computer Science 6</option>
                        <option value="gd-1">GD1 - Game Development 1</option>
                        <option value="gd-2">GD2 - Game Development 2</option>
                        <option value="gd-3">GD3 - Game Development 3</option>
                        <option value="wd-1">WD1 - Web Development 1</option>
                        <option value="wd-2">WD2 - Web Development 2</option>
                        <option value="oz-1">Ozaria 1</option>
                        <option value="oz-2">Ozaria 2</option>
                        <option value="oz-3">Ozaria 3</option>
                        <option value="oz-4">Ozaria 4</option>
                        <option value="3d-1">TinkerCAD 1</option>
                        <option value="3d-2">Blender 1</option>
                    </select>
                    <button type="button" className="btn-compact primary" onClick={() => {
                        handleGenerateManualCertificate(selectedCertCourse);
                        setShowAwardCertificateModal(false);
                    }} disabled={formLoading} style={{ justifyContent: 'center', padding: '10px' }}>
                        <Sparkles size={14} /> Generate Certificate
                    </button>
                </div>
            </Modal>

            <Modal isOpen={showPassChapterModal} onClose={() => setShowPassChapterModal(false)} title="Pass Chapter">
                <form onSubmit={handlePassChapterPreview} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <select aria-label="Chapter" value={selectedChapterId} onChange={(e) => { setSelectedChapterId(e.target.value); setPassPreview(null); }} required className="inline-select" style={{ width: '100%', padding: '8px' }}>
                        <option value="">Select Chapter...</option>
                        <option value="cs1">CS 1</option>
                        <option value="cs2">CS 2</option>
                        <option value="cs3">CS 3</option>
                        <option value="cs4">CS 4</option>
                        <option value="cs5">CS 5</option>
                        <option value="cs6">CS 6</option>
                        <option value="ozaria1">Ozaria 1</option>
                        <option value="ozaria2">Ozaria 2</option>
                        <option value="gd1">GD 1</option>
                        <option value="gd2">GD 2</option>
                        <option value="wd1">WD 1</option>
                        <option value="wd2">WD 2</option>
                        <option value="3d-1">TinkerCAD 1</option>
                        <option value="3d-2">Blender 1</option>
                    </select>
                    <button type="submit" className="btn-compact primary" disabled={passChapterLoading || !selectedChapterId} style={{ justifyContent: 'center', padding: '10px' }}>
                        <Check size={14} /> Preview Pass
                    </button>
                </form>
                <div className={passPreview ? 'dense-preview mt-xs' : undefined} style={passPreview ? { marginTop: '12px' } : undefined}>
                    {/* Always mounted, so screen readers announce the preview when it arrives */}
                    <div className="pv-text" role="status">
                        {passPreview && `Pass will grant ${passPreview.ducks_to_award} ducks and complete ${passPreview.challenges_to_complete} tasks.`}
                    </div>
                    {passPreview && (
                        <button className="btn-compact warning w-full mt-xs" onClick={() => {
                            handlePassChapterConfirm();
                            setShowPassChapterModal(false);
                        }} style={{ padding: '10px' }}>Confirm Pass Chapter</button>
                    )}
                </div>
            </Modal>
        </div>
    );
};

export default AdminUserDashboard;
