import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import client from '../../api/client';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../utils/apiError';
import { 
    ChevronLeft, Users, Trash2, 
    Check, Plus, Settings, Globe, Link2, BookOpen, Key, Copy, Gamepad2, Code, X, UserPlus,
    Rocket, Sparkles, Box
} from 'lucide-react';
import { showConfirm } from '../../utils/confirm';

const getCourseIcon = (courseName, courseId) => {
    const text = `${courseName || ''} ${courseId || ''}`.toLowerCase();
    if (/(^|[^a-z0-9])3d|tinkercad|blender|3d-modeling/.test(text)) return <Box size={24} />;
    if (text.includes('gd') || text.includes('game')) return <Gamepad2 size={24} />;
    if (text.includes('wd') || text.includes('web')) return <Globe size={24} />;
    if (text.includes('cs') || text.includes('computer')) return <Code size={24} />;
    return <BookOpen size={24} />;
};

import AdminPageHeader from '../../components/admin/AdminPageHeader';
import Chat from '../Chat/Chat';
import Skeleton, { SkeletonGroup } from '../../components/common/Skeleton';
import SmartImage from '../../components/common/SmartImage';
import { getApiUrl } from '../../utils/apiUrl';
import { getSocket } from '../../hooks/useChatSocket';
import { SOCKET_EVENTS } from '../../constants/socketEvents';
import { BulkConnectionCardsModal, AddCourseModal, EnrollStudentModal } from '../../components/admin/AdminModals';
import './AdminClassDashboard.css';
import useDocumentTitle from '../../hooks/useDocumentTitle';

// Stored languages may be capitalised (the default is 'Python'); the toggle ids are lowercase
const parseLanguages = (language) => [...new Set((language || '').split(',').map(l => l.trim().toLowerCase()).filter(Boolean))];

const getLanguageIconUrl = (language) => {
    const lang = (language || '').toLowerCase();
    if (lang.includes('python')) return "https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/python/python-original.svg";
    if (lang.includes('javascript') || lang.includes('js')) return "https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/javascript/javascript-original.svg";
    if (lang.includes('html') || lang.includes('css')) return "https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/html5/html5-original.svg";
    if (lang.includes('java') && !lang.includes('javascript')) return "https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/java/java-original.svg";
    if (lang.includes('c++') || lang.includes('cpp')) return "https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/cplusplus/cplusplus-original.svg";
    return null;
};

const AdminClassDashboard = () => {
    useDocumentTitle('Class · Admin');
    const { classId } = useParams();
    const navigate = useNavigate();
    const [classroom, setClassroom] = useState(null);
    const [isLoading, setIsLoading] = useState(true);
    // Why the class could not be read; shown with a Retry only while there is no class on screen
    const [loadError, setLoadError] = useState('');
    const [formLoading, setFormLoading] = useState(false);
    const [allStudents, setAllStudents] = useState([]);
    const [selectedStudentId, setSelectedStudentId] = useState('');
    const [activeTab, setActiveTab] = useState('stream');
    const [joinCode, setJoinCode] = useState(null);
    const [joinUrl, setJoinUrl] = useState(null);

    const [activeModal, setActiveModal] = useState(null);
    const [classroomCards, setClassroomCards] = useState([]);
    const [isFetchingCards, setIsFetchingCards] = useState(false);
    const [cardsFailed, setCardsFailed] = useState(false);
    const [courses, setCourses] = useState([]);
    
    const [isEditingName, setIsEditingName] = useState(false);
    const [editNameValue, setEditNameValue] = useState('');

    const [isTogglingSandbox, setIsTogglingSandbox] = useState(false);
    // The ref blocks a second toggle before React re-renders with the buttons marked as busy
    const languageSaveInFlight = useRef(false);
    const [isSavingLanguage, setIsSavingLanguage] = useState(false);

    const handleToggleSandbox = async () => {
        setIsTogglingSandbox(true);
        try {
            const res = await client.post(`/api/admin/classrooms/${encodeURIComponent(classId)}/sandbox/toggle`);
            const newStatus = res.data?.sandbox_active !== undefined
                ? Boolean(res.data.sandbox_active)
                : !classroom?.sandbox_active;

            setClassroom(prev => ({ ...prev, sandbox_active: newStatus }));
            if (newStatus) {
                toast.success('Sandbox Mode activated! All tests declared passed.');
            } else {
                toast.success('Sandbox Mode deactivated.');
            }
        } catch (err) {
            console.error('Failed to toggle sandbox mode:', err);
            toast.error(getErrorMessage(err, 'Failed to toggle sandbox mode.'));
        } finally {
            setIsTogglingSandbox(false);
        }
    };

    useEffect(() => {
        const socket = getSocket();
        if (!socket) return;
        const handleStatusChanged = (data) => {
            if (data && String(data.classroom_id) === String(classId)) {
                setClassroom(prev => prev ? ({ ...prev, sandbox_active: Boolean(data.sandbox_active) }) : prev);
            }
        };
        socket.on(SOCKET_EVENTS.SANDBOX_STATUS_CHANGED, handleStatusChanged);
        return () => {
            socket.off(SOCKET_EVENTS.SANDBOX_STATUS_CHANGED, handleStatusChanged);
        };
    }, [classId]);

    // Only the first load of a class shows the skeleton; later reloads refresh in place so Chat and open modals stay mounted
    useEffect(() => {
        setClassroom(null);
        setIsLoading(true);
        setLoadError('');
    }, [classId]);

    const fetchClassroomDetails = useCallback(async () => {
        try {
            const res = await client.get(`/api/admin/classrooms/${encodeURIComponent(classId)}`);
            setClassroom(res.data.classroom);
            setLoadError('');

            try {
                const codeRes = await client.get(`/api/admin/classrooms/${encodeURIComponent(classId)}/join-code`);
                if (codeRes.data.status === 'success' || codeRes.data.success) {
                    setJoinCode(codeRes.data.data?.join_code || codeRes.data.join_code);
                    setJoinUrl(codeRes.data.data?.join_url || codeRes.data.join_url || null);
                }
            } catch (err) {
                console.error("Failed to fetch join code:", err);
                toast.error('Failed to load the join code.');
            }
        } catch (err) {
            console.error('Failed to fetch classroom:', err);
            const message = getErrorMessage(err, 'Failed to load classroom details.');
            toast.error(message);
            // Only a class that does not exist sends the admin away. Any other failure, such as a
            // reload after a saved change, keeps the page.
            if (err.response?.status === 404) navigate('/admin/classes');
            else setLoadError(message);
        } finally {
            setIsLoading(false);
        }
    }, [classId, navigate]);

    const fetchAllStudents = useCallback(async () => {
        try {
            const students = [];
            let page = 1;
            let pages = 1;
            do {
                const res = await client.get(`/api/admin/users?role=student&per_page=200&page=${page}`);
                students.push(...(res.data.users || []).filter(u => u.role === 'student'));
                pages = res.data.pages || 1;
                page += 1;
            } while (page <= pages);
            setAllStudents(students);
        } catch (err) {
            console.error('Failed to fetch students list', err);
            toast.error('Failed to load the student list.');
        }
    }, []);

    const fetchCourses = useCallback(async () => {
        try {
            const res = await client.get('/api/admin/crud/courses');
            setCourses(res.data.data || []);
        } catch (err) {
            console.error('Failed to fetch courses list', err);
            toast.error('Failed to load the course list.');
        }
    }, []);

    useEffect(() => {
        fetchClassroomDetails();
        fetchAllStudents();
        fetchCourses();
    }, [fetchClassroomDetails, fetchAllStudents, fetchCourses]);

    const handleAddCourse = async ({ course_id, instance_id }) => {
        setFormLoading(true);
        try {
            const res = await client.post('/api/admin/crud/courseinstances', {
                id: instance_id,
                classroom_id: classId,
                course_id: course_id
            });
            if (res.data) {
                
                setActiveModal(null);
                fetchClassroomDetails();
            }
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to connect course.'));
        } finally {
            setFormLoading(false);
        }
    };

    const handleDisconnectCourse = async (instanceId) => {
        if (!await showConfirm('Are you sure you want to disconnect this course from the classroom?', { title: 'Disconnect Course', destructive: true })) return;
        setFormLoading(true);
        try {
            const res = await client.delete(`/api/admin/crud/courseinstances/${instanceId}`);
            if (res.data) {
                
                fetchClassroomDetails();
            }
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to disconnect course.'));
        } finally {
            setFormLoading(false);
        }
    };

    const fetchClassroomCards = useCallback(async () => {
        setIsFetchingCards(true);
        setCardsFailed(false);
        try {
            const response = await client.get(`/api/admin/classrooms/${encodeURIComponent(classId)}/connection_cards`);
            setClassroomCards(response.data.data?.cards || response.data.cards || []);
            return true;
        } catch (error) {
            console.error('Error fetching cards:', error);
            toast.error('Failed to load connection cards.');
            setClassroomCards([]);
            setCardsFailed(true);
            return false;
        } finally {
            setIsFetchingCards(false);
        }
    }, [classId]);

    const handleToggleLanguage = async (langId) => {
        // Each save sends the whole list, built from the class on screen, so never overlap two
        if (languageSaveInFlight.current) return;
        const currentLangs = parseLanguages(classroom.language);
        const newLangs = currentLangs.includes(langId)
            ? currentLangs.filter(l => l !== langId)
            : [...currentLangs, langId];
        const newLanguageStr = newLangs.join(',');

        languageSaveInFlight.current = true;
        setIsSavingLanguage(true);
        try {
            const res = await client.put(`/api/admin/classrooms/${encodeURIComponent(classId)}`, {
                name: classroom.name,
                language: newLanguageStr
            });
            if (res.data.status === 'success' || res.data.success) {
                // Stay locked until the class on screen holds the new list
                await fetchClassroomDetails();
            }
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to update languages.'));
        } finally {
            languageSaveInFlight.current = false;
            setIsSavingLanguage(false);
        }
    };

    const handleUpdateName = async () => {
        const name = editNameValue.trim();
        if (!name) {
            toast.error('Classroom name is required.');
            return;
        }
        if (name === classroom.name) {
            setIsEditingName(false);
            return;
        }
        setFormLoading(true);
        try {
            const res = await client.put(`/api/admin/classrooms/${encodeURIComponent(classId)}`, { 
                name,
                language: classroom.language
            });
            if (res.data.status === 'success' || res.data.success) {
                
                fetchClassroomDetails();
                setIsEditingName(false);
            }
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to update name.'));
        } finally {
            setFormLoading(false);
        }
    };

    const handleRegenerateJoinCode = async () => {
        setFormLoading(true);
        try {
            const res = await client.post(`/api/admin/classrooms/${encodeURIComponent(classId)}/join-code/regenerate`);
            if (res.data.status === 'success' || res.data.success) {
                
                fetchClassroomDetails();
            }
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to regenerate code.'));
        } finally {
            setFormLoading(false);
        }
    };

    const handleEnrollStudent = async (studentIdToEnroll) => {
        const targetId = studentIdToEnroll || selectedStudentId;
        if (!targetId) return;
        setFormLoading(true);
        try {
            const res = await client.post(`/api/admin/classrooms/${encodeURIComponent(classId)}/enroll`, {
                student_id: Number(targetId)
            });
            if (res.data.status === 'success' || res.data.success) {
                
                setSelectedStudentId('');
                setActiveModal(null);
                fetchClassroomDetails();
            }
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to enroll student.'));
        } finally {
            setFormLoading(false);
        }
    };

    const handleUnenrollStudent = async (studentId) => {
        if (!await showConfirm('Are you sure you want to remove this student from the classroom?', { title: 'Remove Student', destructive: true })) return;
        setFormLoading(true);
        try {
            const res = await client.post(`/api/admin/classrooms/${encodeURIComponent(classId)}/unenroll`, {
                student_id: studentId
            });
            if (res.data.status === 'success' || res.data.success) {
                
                fetchClassroomDetails();
            }
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to unenroll student.'));
        } finally {
            setFormLoading(false);
        }
    };


    if (!classroom && !isLoading && loadError) {
        return (
            <div className="admin-class-dashboard">
                <div className="back-navigation">
                    <button type="button" onClick={() => navigate('/admin/classes')} className="back-btn-text" aria-label="Back to Classroom Directory">
                        <ChevronLeft size={16} aria-hidden="true" /> Back to Directory
                    </button>
                </div>
                <p role="alert">{loadError}</p>
                <button type="button" className="secondary-btn" onClick={() => { setIsLoading(true); fetchClassroomDetails(); }}>
                    Retry
                </button>
            </div>
        );
    }

    if (isLoading || !classroom) {
        return (
            <SkeletonGroup label="Loading class…" className="admin-class-dashboard">
                <div className="dashboard-header">
                    <Skeleton height="40px" width="300px" data-testid="skeleton-title" className="skeleton-title" />
                </div>
                <div className="dashboard-layout">
                    <div className="main-content">
                        <Skeleton height="300px" className="skeleton-card" />
                    </div>
                </div>
            </SkeletonGroup>
        );
    }

    const roster = classroom.students || [];

    const enrolledIds = new Set((classroom.students || []).map(s => s.id));
    const availableStudents = allStudents.filter(s => !enrolledIds.has(s.id));

    return (
        <div className="admin-class-dashboard">
            <div className="back-navigation">
                <button 
                    onClick={() => navigate('/admin/classes')} 
                    className="back-btn-text"
                    aria-label="Back to Classroom Directory"
                >
                    <ChevronLeft size={16} aria-hidden="true" /> Back to Directory
                </button>
            </div>

            <div className="classroom-banner">
                <div className="banner-content">
                    {isEditingName ? (
                        <div className="name-edit-container" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <input
                                type="text"
                                aria-label="Classroom name"
                                value={editNameValue}
                                onChange={(e) => setEditNameValue(e.target.value)}
                                className="name-edit-input"
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleUpdateName();
                                    if (e.key === 'Escape') setIsEditingName(false);
                                }}
                                style={{
                                    fontSize: '24px',
                                    fontWeight: 'bold',
                                    padding: '4px 8px',
                                    borderRadius: '4px',
                                    border: '1px solid #ccc',
                                    background: 'transparent',
                                    color: 'inherit'
                                }}
                            />
                            <button type="button" onClick={handleUpdateName} className="btn-action-sm primary" disabled={formLoading} aria-label="Save classroom name">
                                <Check size={16} aria-hidden="true" />
                            </button>
                        </div>
                    ) : (
                        <h1 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            {classroom.name}
                            <button 
                                onClick={() => { setEditNameValue(classroom.name); setIsEditingName(true); }}
                                className="btn-icon-only"
                                aria-label="Edit classroom name"
                                style={{ opacity: 0.7, cursor: 'pointer', background: 'none', border: 'none', padding: 0 }}
                            >
                                <Settings size={18} />
                            </button>
                            <div className="banner-langs" style={{ display: 'flex', gap: '4px', marginLeft: '8px' }}>
                                {(classroom.language || '').split(',').map(l => l.trim()).filter(Boolean).map((lang, idx) => {
                                    const iconUrl = getLanguageIconUrl(lang);
                                    return iconUrl ? (
                                        <img key={idx} src={iconUrl} alt={lang} className="banner-lang-icon" title={lang} />
                                    ) : (
                                        <span key={idx} className="banner-lang-badge">{lang}</span>
                                    );
                                })}
                            </div>
                        </h1>
                    )}
                </div>
                <div className="banner-actions">
                    {joinCode && (
                        <div className="banner-join-code" title="Classroom Join Code">
                            <span className="join-code-label">Code:</span>
                            <span className="join-code-val">{joinCode}</span>
                        </div>
                    )}
                    <button className="secondary-btn" onClick={async () => { await fetchClassroomDetails(); setActiveModal('bulk_connection_cards'); }}>
                        Print Connection Cards
                    </button>
                    
                </div>
            </div>

            <div className="admin-sandbox-toolbar" data-testid="admin-sandbox-banner">
                <div className="sandbox-toolbar-status">
                    {classroom?.sandbox_active ? (
                        <div className="sandbox-active-badge glowing" data-testid="sandbox-active-badge">
                            <span className="sandbox-glowing-dot" />
                            <span>🟢 Sandbox Mode Active — All Tests Passed</span>
                        </div>
                    ) : (
                        <div className="sandbox-inactive-badge">
                            <span className="sandbox-status-label">Sandbox Mode:</span>
                            <span className="sandbox-status-val">Standard Mode</span>
                        </div>
                    )}
                </div>

                <div className="sandbox-toolbar-actions">
                    {classroom?.sandbox_active ? (
                        <button 
                            type="button" 
                            className="btn-sandbox-end"
                            onClick={handleToggleSandbox}
                            disabled={isTogglingSandbox}
                        >
                            {isTogglingSandbox ? 'Ending...' : 'End Sandbox'}
                        </button>
                    ) : (
                        <button 
                            type="button" 
                            className="btn-sandbox-enable"
                            onClick={handleToggleSandbox}
                            disabled={isTogglingSandbox}
                        >
                            <Rocket size={16} />
                            <span>{isTogglingSandbox ? 'Enabling...' : '🚀 Declare "All Tests Passed" / Enable Sandbox'}</span>
                        </button>
                    )}
                </div>
            </div>

            <div className="classroom-tabs" role="tablist" aria-label="Classroom navigation tabs">
                <button 
                    id="tab-stream" 
                    role="tab"
                    aria-selected={activeTab === 'stream'} 
                    aria-controls="pane-stream" 
                    className={`tab-btn ${activeTab === 'stream' ? 'active' : ''}`} 
                    onClick={() => setActiveTab('stream')}
                >
                    Stream
                </button>
                <button 
                    id="tab-classwork" 
                    role="tab"
                    aria-selected={activeTab === 'classwork'} 
                    aria-controls="pane-classwork" 
                    className={`tab-btn ${activeTab === 'classwork' ? 'active' : ''}`} 
                    onClick={() => setActiveTab('classwork')}
                >
                    Classwork
                </button>
                <button 
                    id="tab-people" 
                    role="tab"
                    aria-selected={activeTab === 'people'} 
                    aria-controls="pane-people" 
                    className={`tab-btn ${activeTab === 'people' ? 'active' : ''}`} 
                    onClick={() => setActiveTab('people')}
                >
                    People
                </button>
            </div>

            <div className="tab-content">
                {activeTab === 'stream' && (
                    <div className="tab-pane stream-pane" id="pane-stream" role="tabpanel" aria-labelledby="tab-stream">
                        <div className="stream-chat-wrapper">
                            <Chat filterClassroomId={classId} />
                        </div>
                    </div>
                )}

                {activeTab === 'classwork' && (
                    <div className="tab-pane classwork-pane" id="pane-classwork" role="tabpanel" aria-labelledby="tab-classwork">
                        <div className="admin-class-grid single-column">
                            <div className="control-panel-card assignments-card">
                                <div className="card-custom-header">
                                    <div className="title-section">
                                        <BookOpen size={20} />
                                        <h3>Classroom Languages</h3>
                                    </div>
                                </div>
                                <div className="language-toggles" style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', padding: '16px 24px' }}>
                                    {[
                                        { id: 'python', label: 'Python', icon: getLanguageIconUrl('python') },
                                        { id: 'javascript', label: 'JavaScript', icon: getLanguageIconUrl('javascript') },
                                        { id: 'html', label: 'HTML/CSS', icon: getLanguageIconUrl('html') },
                                        { id: 'java', label: 'Java', icon: getLanguageIconUrl('java') },
                                        { id: 'cpp', label: 'C++', icon: getLanguageIconUrl('cpp') }
                                    ].map(langOption => {
                                        const isActive = parseLanguages(classroom.language).includes(langOption.id);
                                        return (
                                            <button
                                                key={langOption.id}
                                                type="button"
                                                onClick={() => handleToggleLanguage(langOption.id)}
                                                aria-pressed={isActive}
                                                // Not `disabled`, which would drop keyboard focus
                                                aria-disabled={isSavingLanguage}
                                                style={{
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    alignItems: 'center',
                                                    gap: '8px',
                                                    padding: '12px',
                                                    borderRadius: '8px',
                                                    border: `2px solid ${isActive ? 'var(--blue-600)' : 'transparent'}`,
                                                    background: isActive ? 'var(--btn-secondary-bg)' : 'var(--bg-secondary)',
                                                    cursor: isSavingLanguage ? 'progress' : 'pointer',
                                                    opacity: isSavingLanguage ? 0.6 : 1,
                                                    transition: 'all 0.2s'
                                                }}
                                                title={`Toggle ${langOption.label}`}
                                            >
                                                <img src={langOption.icon} alt={langOption.label} style={{ width: '32px', height: '32px' }} />
                                                <span style={{ fontSize: '0.85rem', fontWeight: isActive ? '600' : '400', color: 'var(--text-primary)' }}>{langOption.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="control-panel-card assignments-card">
                                <div className="card-custom-header">
                                    <div className="title-section">
                                        <BookOpen size={20} />
                                        <h3>Connected Courses</h3>
                                    </div>
                                    <button 
                                        type="button" 
                                        className="btn-action-sm primary add-course-btn"
                                        onClick={() => setActiveModal('add_course')}
                                        title="Add Connected Course"
                                        aria-label="Add Connected Course"
                                    >
                                        <Plus size={16} /> Add Course
                                    </button>
                                </div>
                                <div className="assignments-list">
                                    {classroom.course_assignments && classroom.course_assignments.length > 0 ? (
                                        classroom.course_assignments.map(assign => (
                                            <div key={assign.id} className="assignment-tile">
                                                <div className="tile-icon-wrapper">
                                                    {getCourseIcon(assign.course_name, assign.course_id)}
                                                </div>
                                                <span className="tile-label" title={assign.course_name || assign.course_id || 'Untitled Course'}>
                                                    {assign.course_name || assign.course_id || 'Untitled Course'}
                                                </span>
                                                <button
                                                    type="button"
                                                    className="tile-remove-btn"
                                                    onClick={() => handleDisconnectCourse(assign.id)}
                                                    disabled={formLoading}
                                                    title="Disconnect Course"
                                                    aria-label={`Disconnect course ${assign.course_name || assign.course_id}`}
                                                >
                                                    <X size={14} />
                                                </button>
                                            </div>
                                        ))
                                    ) : (
                                        <div className="empty-roster-msg">No courses connected.</div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {activeTab === 'people' && (
                    <div className="tab-pane people-pane" id="pane-people" role="tabpanel" aria-labelledby="tab-people">
                        <div className="admin-class-grid single-column">
                            <div className="control-panel-card roster-card">
                                <div className="card-custom-header">
                                    <div className="title-section">
                                        <h3>Students</h3>
                                    </div>
                                    <button 
                                        type="button"
                                        className="btn-action-sm primary" 
                                        onClick={() => setActiveModal('enroll_student')}
                                        title="Enroll Student"
                                        aria-label="Enroll Student"
                                    >
                                        <UserPlus size={18} />
                                    </button>
                                </div>

                                <div className="roster-list-container">
                                    {roster.length > 0 ? (
                                        <div className="roster-list">
                                            {roster.map(student => (
                                                <div key={student.id} className="roster-item">
                                                    <div role="button" tabIndex={0} className="student-info cursor-pointer" onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => navigate(`/admin/users/${student.id}`)}>
                                                        <SmartImage 
                                                            src={student.profile_picture ? getApiUrl(`/user/profile_pictures/${student.profile_picture}`) : ''} 
                                                            alt="" 
                                                            className="avatar-tiny"
                                                            fallbackType="avatar"
                                                        />
                                                        <div className="student-names">
                                                            <span className="name">{student.nickname || student.username}</span>
                                                            <span className="handle">@{student.username}</span>
                                                        </div>
                                                        <span
                                                            className={`status-dot ${student.is_online ? 'online' : 'offline'}`}
                                                            role="img"
                                                            aria-label={student.is_online ? 'Online' : 'Offline'}
                                                            title={student.is_online ? 'Online' : 'Offline'}
                                                        />
                                                    </div>
                                                    <button 
                                                        type="button" 
                                                        className="btn-action-sm danger unenroll-btn"
                                                        onClick={() => handleUnenrollStudent(student.id)}
                                                        disabled={formLoading}
                                                    >
                                                        Remove
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <div className="empty-roster-msg">No students found.</div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                )}


            </div>
            <BulkConnectionCardsModal
                isOpen={activeModal === 'bulk_connection_cards'}
                onClose={() => setActiveModal(null)}
                classroomCards={classroomCards}
                isFetchingCards={isFetchingCards}
                cardsFailed={cardsFailed}
                fetchClassroomCards={fetchClassroomCards}
            />
            <AddCourseModal
                key={activeModal}
                isOpen={activeModal === 'add_course'}
                onClose={() => setActiveModal(null)}
                onSubmit={handleAddCourse}
                courses={courses}
                loading={formLoading}
            />
            <EnrollStudentModal
                isOpen={activeModal === 'enroll_student'}
                onClose={() => setActiveModal(null)}
                onEnroll={handleEnrollStudent}
                availableStudents={availableStudents}
                joinCode={joinCode}
                joinUrl={joinUrl}
                onRegenerateJoinCode={handleRegenerateJoinCode}
                loading={formLoading}
            />
        </div>
    );
};

export default AdminClassDashboard;
