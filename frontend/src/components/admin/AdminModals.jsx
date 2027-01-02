import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Key, Copy, RefreshCw, HelpCircle, Printer } from 'lucide-react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import SmartImage from '../common/SmartImage';
import ConnectionQr from './ConnectionQr';
import DuckIcon from '../Icons/DuckIcon';
import { getApiUrl } from '../../utils/apiUrl';

// Ties an invalid field to its message: spread on the field, and render <FieldError> with the same id.
const invalidProps = (id, error) => (error ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {});

const FieldError = ({ id, error }) => (
    <span id={`${id}-error`} className="error-message" role="alert">{error}</span>
);

// The validated modal form: a rejected submit moves focus to the first invalid field.
const ValidatedForm = ({ onSubmit, formErrors, children }) => {
    const formRef = useRef(null);

    useEffect(() => {
        formRef.current?.querySelector('[aria-invalid="true"]')?.focus();
    }, [formErrors]);

    return (
        <form ref={formRef} onSubmit={onSubmit} className="admin-form admin-modal-form" noValidate>
            {children}
        </form>
    );
};

export const CreateUserModal = ({ isOpen, onClose, onSubmit, formErrors = {}, loading, defaultRole = 'student' }) => {
    const [showPassword, setShowPassword] = useState(false);
    const [role, setRole] = useState(defaultRole || 'student');
    const [prevOpen, setPrevOpen] = useState(isOpen);
    const [prevDefaultRole, setPrevDefaultRole] = useState(defaultRole);

    if (isOpen !== prevOpen || defaultRole !== prevDefaultRole) {
        setPrevOpen(isOpen);
        setPrevDefaultRole(defaultRole);
        if (isOpen) {
            setRole(defaultRole || 'student');
            setShowPassword(false);
        }
    }

    return (
    <Modal isOpen={isOpen} onClose={onClose} title="Create New User">
        <ValidatedForm onSubmit={onSubmit} formErrors={formErrors}>
            <div className="form-group">
                <label htmlFor="create-user-role">Role</label>
                <select
                    id="create-user-role"
                    name="role"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="admin-select"
                >
                    <option value="student">Student</option>
                    <option value="parent">Parent</option>
                    <option value="observer">Observer</option>
                    <option value="admin">Administrator</option>
                </select>
            </div>
            <div className={`form-group ${formErrors.username ? 'has-error' : ''}`}>
                <label htmlFor="input-13">Username</label>
                <input id="input-13" {...invalidProps("input-13", formErrors.username)} type="text" name="username" placeholder="lowercase_only" />
                {formErrors.username ? (
                    <FieldError id="input-13" error={formErrors.username} />
                ) : (
                    <small>3-30 chars, lowercase, numbers, or underscores.</small>
                )}
            </div>
            <div className={`form-group ${formErrors.password ? 'has-error' : ''}`}>
                <label htmlFor="input-22">Initial Password</label>
                <div className="pos-rel">
                    <input id="input-22" {...invalidProps("input-22", formErrors.password)}
                        type={showPassword ? "text" : "password"} 
                        name="password" 
                        className="pr-2-5rem"
                    />
                    <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="password-toggle-btn"
                        aria-label="Show password"
                        aria-pressed={showPassword}
                    >
                        {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                    </button>
                </div>
                {formErrors.password && <FieldError id="input-22" error={formErrors.password} />}
            </div>
            {role === 'student' ? (
                <div className="form-group">
                    <label htmlFor="input-41">Starting Duck Balance</label>
                    <input id="input-41" type="number" name="ducks" defaultValue="0" min="0" />
                </div>
            ) : (
                <input type="hidden" name="ducks" value="0" />
            )}
            <button type="submit" className="btn-primary" disabled={loading}>
                {loading ? 'Creating...' : 'Create User'}
            </button>
        </ValidatedForm>
    </Modal>
    );
};

export const AdjustDucksModal = ({ isOpen, onClose, onSubmit, user, users, formErrors, loading }) => (
    <Modal isOpen={isOpen} onClose={onClose} title="Adjust Duck Balance">
        <ValidatedForm onSubmit={onSubmit} formErrors={formErrors}>
            <div className="form-group">
                {user
                    ? <div id="adjust-ducks-user-label" className="form-label">Target User</div>
                    : <label htmlFor="adjust-ducks-user">Target User</label>}
                {user ? (
                    <div className="user-badge-display" role="group" aria-labelledby="adjust-ducks-user-label">
                        <SmartImage 
                            src={user.profile_picture ? getApiUrl(`/user/profile_pictures/${user.profile_picture}`) : ''} 
                            alt="" 
                            className="avatar-small"
                            fallbackType="avatar"
                        />
                        <div className="user-info-text">
                            <span className="user-nickname">{user.nickname || user.username}</span>
                            <span className="user-handle">@{user.username}</span>
                        </div>
                        <input type="hidden" name="username" value={user.username} />
                    </div>
                ) : (
                    <select id="adjust-ducks-user" name="username" className="admin-select">
                        <option value="">Select a user...</option>
                        {users.map(u => (
                            <option key={u.id} value={u.username}>
                                {u.username} (Balance: 🦆 {(u.duck_balance ?? 0).toFixed(1)})
                            </option>
                        ))}
                    </select>
                )}
            </div>
            <div className={`form-group ${formErrors.amount ? 'has-error' : ''}`}>
                <label htmlFor="input-83">Adjustment Amount</label>
                <input id="input-83" {...invalidProps("input-83", formErrors.amount)} type="number" name="amount" step="any" placeholder="e.g. 10 or -5" />
                {formErrors.amount ? (
                    <FieldError id="input-83" error={formErrors.amount} />
                ) : (
                    <small>Positive to add, negative to subtract.</small>
                )}
            </div>
            <button type="submit" className="btn-primary" disabled={loading}>
                {loading ? 'Applying...' : 'Apply Adjustment'}
            </button>
        </ValidatedForm>
    </Modal>
);

export const AdjustPacketsModal = ({ isOpen, onClose, onSubmit, user, users, formErrors, loading }) => (
    <Modal isOpen={isOpen} onClose={onClose} title="Adjust Packets Balance">
        <ValidatedForm onSubmit={onSubmit} formErrors={formErrors}>
            <div className="form-group">
                {user
                    ? <div id="adjust-packets-user-label" className="form-label">Target User</div>
                    : <label htmlFor="adjust-packets-user">Target User</label>}
                {user ? (
                    <div className="user-badge-display" role="group" aria-labelledby="adjust-packets-user-label">
                        <SmartImage 
                            src={user.profile_picture ? getApiUrl(`/user/profile_pictures/${user.profile_picture}`) : ''} 
                            alt="" 
                            className="avatar-small"
                            fallbackType="avatar"
                        />
                        <div className="user-info-text">
                            <span className="user-nickname">{user.nickname || user.username}</span>
                            <span className="user-handle">@{user.username}</span>
                        </div>
                        <input type="hidden" name="username" value={user.username} />
                    </div>
                ) : (
                    <select id="adjust-packets-user" name="username" className="admin-select">
                        <option value="">Select a user...</option>
                        {users.map(u => (
                            <option key={u.id} value={u.username}>
                                {u.username} (Balance: 📦 {(u.packets ?? 0).toFixed(4)})
                            </option>
                        ))}
                    </select>
                )}
            </div>
            <div className={`form-group ${formErrors.amount ? 'has-error' : ''}`}>
                <label htmlFor="input-129">Adjustment Amount</label>
                <input id="input-129" {...invalidProps("input-129", formErrors.amount)} type="number" name="amount" step="any" placeholder="e.g. 10 or -5" />
                {formErrors.amount ? (
                    <FieldError id="input-129" error={formErrors.amount} />
                ) : (
                    <small>Positive to add, negative to subtract.</small>
                )}
            </div>
            <button type="submit" className="btn-primary" disabled={loading}>
                {loading ? 'Applying...' : 'Apply Adjustment'}
            </button>
        </ValidatedForm>
    </Modal>
);

export const ResetPasswordModal = ({ isOpen, onClose, onSubmit, user, formErrors, loading }) => {
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);

    return (
    <Modal isOpen={isOpen} onClose={onClose} title="Reset User Password">
        <ValidatedForm onSubmit={onSubmit} formErrors={formErrors}>
            <div className="form-group">
                <label htmlFor="input-178">User</label>
                <input id="input-178" type="text" name="username" value={user?.username || ''} readOnly className="readonly" />
            </div>
            <div className={`form-group ${formErrors.new_password ? 'has-error' : ''}`}>
                <label htmlFor="input-182">New Password</label>
                <div className="pos-rel">
                    <input id="input-182" {...invalidProps("input-182", formErrors.new_password)}
                        type={showNewPassword ? "text" : "password"} 
                        name="new_password" 
                        className="pr-2-5rem"
                    />
                    <button
                        type="button"
                        onClick={() => setShowNewPassword(!showNewPassword)}
                        className="password-toggle-btn"
                        aria-label="Show new password"
                        aria-pressed={showNewPassword}
                    >
                        {showNewPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                    </button>
                </div>
                {formErrors.new_password && <FieldError id="input-182" error={formErrors.new_password} />}
            </div>
            <div className={`form-group ${formErrors.confirm_password ? 'has-error' : ''}`}>
                <label htmlFor="input-201">Confirm Password</label>
                <div className="pos-rel">
                    <input id="input-201" {...invalidProps("input-201", formErrors.confirm_password)}
                        type={showConfirmPassword ? "text" : "password"} 
                        name="confirm_password" 
                        className="pr-2-5rem"
                    />
                    <button
                        type="button"
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        className="password-toggle-btn"
                        aria-label="Show confirm password"
                        aria-pressed={showConfirmPassword}
                    >
                        {showConfirmPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                    </button>
                </div>
                {formErrors.confirm_password && <FieldError id="input-201" error={formErrors.confirm_password} />}
            </div>
            <button type="submit" className="btn-warning" disabled={loading}>
                {loading ? 'Resetting...' : 'Reset Password'}
            </button>
        </ValidatedForm>
    </Modal>
    );
};

export const AddBannedWordModal = ({ isOpen, onClose, onSubmit, newWord, setNewWord, loading }) => (
    <Modal isOpen={isOpen} onClose={onClose} title="Add Banned Word">
        <form onSubmit={onSubmit} className="admin-form admin-modal-form">
            <div className="form-group">
                <label htmlFor="input-256">Word to Ban</label>
                <input id="input-256" 
                    type="text" 
                    value={newWord}
                    onChange={(e) => setNewWord(e.target.value)}
                    placeholder="e.g. badword" 
                    required
                />
            </div>
            <button type="submit"   disabled={loading} className="btn-primary bg-gradient-error">
                {loading ? 'Adding...' : 'Ban Word'}
            </button>
        </form>
    </Modal>
);

export const ManageChildrenModal = ({ isOpen, onClose, parent, students = [], parentChildren, onToggleLink, loading }) => {
    const childIds = new Set(parentChildren.map(c => c.id));

    return (
        <Modal isOpen={isOpen} onClose={onClose} title={`Manage Children: ${parent?.username || ''}`}>
            <div className="admin-form admin-modal-form">
                <div className="form-group">
                    <div id="manage-children-label" className="form-label">Select Students to Link</div>
                    <div className="students-list-container" role="group" aria-labelledby="manage-children-label">
                        {students.length === 0 ? (
                            <p className="text-muted text-sm text-center">No students found.</p>
                        ) : (
                            students.map(s => {
                                const isLinked = childIds.has(s.id);
                                return (
                                    <div key={s.id} className="student-list-item">
                                        <div className="d-flex align-center gap-10px">
                                            <SmartImage 
                                                src={s.profile_picture ? getApiUrl(`/user/profile_pictures/${s.profile_picture}`) : ''} 
                                                alt="" 
                                                
                                                fallbackType="avatar" className="avatar-small w-32px h-32px radius-8 object-cover" />
                                            <div>
                                                <div className="fw-semibold text-sm">{s.nickname || s.username}</div>
                                                <div className="text-xs text-muted">@{s.username}</div>
                                            </div>
                                        </div>
                                        <button 
                                            type="button"
                                            className={`btn-primary ${isLinked ? 'danger' : ''} btn-small-link`}
                                            onClick={() => onToggleLink(parent.id, s.id, isLinked)}
                                            disabled={loading}
                                            aria-label={`${isLinked ? 'Unlink' : 'Link'} ${s.nickname || s.username} (@${s.username})`}
                                        >
                                            {isLinked ? 'Unlink' : 'Link'}
                                        </button>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
                <div className="d-flex justify-end mt-20px">
                    <button type="button"  onClick={onClose} className="btn-secondary btn-secondary-styled">
                        Close
                    </button>
                </div>
            </div>
        </Modal>
    );
};

export const ConnectionCardModal = ({ isOpen, onClose, student, connectionCode }) => {
    if (!student || !connectionCode) return null;

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Connection Card">
            <div className="connection-card-container text-center p-1rem">
                <div className="connection-card-preview">
                    <h3 className="m-0 mb-xs text-slate-800">{student.nickname || student.username}</h3>
                    <div className="text-sm text-muted mb-md">@{student.username}</div>
                    <ConnectionQr code={connectionCode} alt="QR Code" className="w-150px h-150px" />
                    <div className="connection-code-container mt-md">
                        <span className="text-sm text-muted d-block mb-4px">Connection Code</span>
                        <span className="connection-code-text">{connectionCode}</span>
                    </div>
                </div>
                <div className="mt-1-5rem d-flex justify-center">
                    <button className="btn-icon" onClick={() => window.print()} title="Print Card" aria-label="Print Card">
                        <Printer size={24} />
                    </button>
                </div>
            </div>
            <style>{`
                @media print {
                    body * { visibility: hidden; }
                    .connection-card-container, .connection-card-container * { visibility: visible; }
                    .connection-card-container { position: absolute; left: 0; top: 0; width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; }
                    .connection-card-container button, .modal-header { display: none !important; }
                }
            `}</style>
        </Modal>
    );
};

export const BulkConnectionCardsModal = ({ isOpen, onClose, classroomCards = [], isFetchingCards, fetchClassroomCards, cardsFailed = false }) => {
    useEffect(() => {
        if (isOpen) {
            if (fetchClassroomCards) fetchClassroomCards();
        }
    }, [isOpen, fetchClassroomCards]);

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Print Cohort Connection Cards" width="80%">
            <div className="bulk-cards-modal-content p-1rem">
                {isFetchingCards ? (
                    <div className="text-center p-3rem text-muted no-print">
                        <p>Generating cards and connection codes...</p>
                    </div>
                ) : classroomCards.length === 0 ? (
                    <div className="text-center p-3rem text-muted no-print">
                        <p>{cardsFailed ? 'Cards failed to load.' : 'No students found in this classroom.'}</p>
                    </div>
                ) : (
                    <div>
                        <div className="d-flex justify-between align-center mb-1-5rem no-print">
                            <span className="text-muted text-sm bulk-cards-summary">
                                Found <strong>{classroomCards.length}</strong> connection cards. Ready for printing.
                            </span>
                            <button 
                                className="btn-primary btn-primary-styled-print" 
                                onClick={() => window.print()} 
                            >
                                Print {classroomCards.length} Cards
                            </button>
                        </div>

                        {/* On-screen preview and print container */}
                        <div className="bulk-cards-print-container">
                            {classroomCards.map(card => {
                                return (
                                    <div key={card.id} className="bulk-print-card">
                                        <h3 className="card-student-name mb-2px">{card.nickname || card.username}</h3>
                                        <div className="text-0-85rem text-muted mb-0-75rem text-center break-all">@{card.username}</div>
                                        <div className="card-qr-wrapper">
                                            <ConnectionQr code={card.connection_code} alt={`QR Code for ${card.username}`} className="card-qr-img" />
                                        </div>
                                        <div className="card-code-wrapper">
                                            <span className="card-code-label">Connection Code</span>
                                            <span className="card-code-value">{card.connection_code}</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>

            <style>{`
                /* Screen Preview Styling */
                .bulk-cards-print-container {
                    display: grid;
                    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
                    gap: 20px;
                    padding: 10px;
                    max-height: 60vh;
                    overflow-y: auto;
                    background: var(--bg-primary);
                    border: 1px solid var(--border-subtle);
                    border-radius: 12px;
                }
                
                .bulk-print-card {
                    background: white;
                    border: 1.5px dashed var(--border-rich);
                    border-radius: 12px;
                    padding: 1.25rem;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: space-between;
                    box-shadow: 0 2px 4px rgba(0,0,0,0.02);
                    transition: transform 0.2s, box-shadow 0.2s;
                    break-inside: avoid;
                    page-break-inside: avoid;
                }
                
                .bulk-print-card:hover {
                    transform: translateY(-2px);
                    box-shadow: 0 4px 12px rgba(0,0,0,0.05);
                }
                
                .card-student-name {
                    margin: 0 0 0.75rem 0;
                    color: var(--text-primary);
                    font-size: 1.1rem;
                    font-weight: 700;
                    text-align: center;
                    word-break: break-all;
                }
                
                .card-qr-wrapper {
                    background: var(--bg-secondary);
                    padding: 8px;
                    border-radius: 8px;
                    border: 1px solid var(--border-subtle);
                    margin-bottom: 0.75rem;
                    display: flex;
                    justify-content: center;
                    align-items: center;
                }
                
                .card-qr-img {
                    width: 140px;
                    height: 140px;
                    display: block;
                }
                
                .card-code-wrapper {
                    width: 100%;
                    padding: 0.5rem;
                    background: var(--bg-tertiary);
                    border-radius: 8px;
                    border: 1px solid var(--border-subtle);
                    text-align: center;
                }
                
                .card-code-label {
                    font-size: 0.7rem;
                    color: var(--text-muted);
                    display: block;
                    text-transform: uppercase;
                    letter-spacing: 0.5px;
                    margin-bottom: 2px;
                }
                
                .card-code-value {
                    font-size: 1.25rem;
                    font-weight: 800;
                    letter-spacing: 2px;
                    color: var(--text-primary);
                }

                /* Phones: the modal body is the only scroller, and names keep whole words */
                @media screen and (max-width: 800px) {
                    .bulk-cards-print-container {
                        max-height: none;
                    }
                    .card-student-name {
                        word-break: normal;
                        overflow-wrap: anywhere;
                    }
                }

                /* Printing Overrides */
                @media print {
                    /* Reset all fixed positions and restricted heights on ancestors to allow pagination */
                    html, body, #root, .admin-modal-overlay, .admin-modal-content, .modal-body {
                        height: auto !important;
                        min-height: auto !important;
                        max-height: none !important;
                        overflow: visible !important;
                        position: static !important;
                        transform: none !important;
                        margin: 0 !important;
                        padding: 0 !important;
                    }

                    .modal-header, .close-btn, .no-print {
                        display: none !important;
                    }

                    /* Hide everything in the body except our print container */
                    body * {
                        visibility: hidden !important;
                    }
                    
                    /* Make print container and all its descendants visible */
                    .bulk-cards-print-container, 
                    .bulk-cards-print-container *, 
                    .bulk-print-card, 
                    .bulk-print-card * {
                        visibility: visible !important;
                    }
                    
                    /* Position print container at top left of printable area */
                    .bulk-cards-print-container {
                        position: absolute !important;
                        left: 0 !important;
                        top: 0 !important;
                        width: 100% !important;
                        max-height: none !important;
                        overflow: visible !important;
                        border: none !important;
                        background: transparent !important;
                        padding: 0 !important;
                        
                        /* Setup 3-column grid layout for printing */
                        display: grid !important;
                        grid-template-columns: repeat(3, 1fr) !important;
                        gap: 15px !important;
                    }
                    
                    .bulk-print-card {
                        border: 1px dashed var(--border-rich) !important;
                        border-radius: 8px !important;
                        padding: 10px !important;
                        box-shadow: none !important;
                        background: white !important;
                        page-break-inside: avoid !important;
                        break-inside: avoid !important;
                        box-sizing: border-box !important;
                    }

                    .card-student-name {
                        color: black !important;
                        font-size: 1rem !important;
                    }

                    .card-qr-img {
                        width: 120px !important;
                        height: 120px !important;
                    }

                    .card-code-wrapper {
                        background: var(--bg-tertiary) !important;
                        -webkit-print-color-adjust: exact !important; /* Keep background color in print */
                        print-color-adjust: exact !important;
                    }

                    .card-code-value {
                        color: black !important;
                        font-size: 1.1rem !important;
                    }
                }
            `}</style>
        </Modal>
    );
};

export const AddCourseModal = ({ isOpen, onClose, onSubmit, courses = [], loading }) => {
    const [selectedCourseId, setSelectedCourseId] = useState('');
    const [instanceId, setInstanceId] = useState('');
    const [customCourseId, setCustomCourseId] = useState('');

    const handleSubmit = (e) => {
        e.preventDefault();
        const finalCourseId = selectedCourseId === 'custom' ? customCourseId.trim() : selectedCourseId;
        const finalInstanceId = instanceId.trim();
        if (!finalCourseId || !finalInstanceId) return;
        onSubmit({ course_id: finalCourseId, instance_id: finalInstanceId });
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Connect Course to Classroom">
            <form onSubmit={handleSubmit} className="admin-form admin-modal-form" noValidate>
                <div className="form-group">
                    <label htmlFor="course-select">Select Course</label>
                    <select
                        id="course-select"
                        value={selectedCourseId}
                        onChange={(e) => setSelectedCourseId(e.target.value)}
                        required
                    >
                        <option value="">-- Select a Course --</option>
                        {courses.map(course => (
                            <option key={course.id} value={course.id}>
                                {course.name}
                            </option>
                        ))}
                        <option value="custom">-- Enter Custom Course ID --</option>
                    </select>
                </div>

                {selectedCourseId === 'custom' && (
                    <div className="form-group">
                        <label htmlFor="custom-course-id">Custom Course ID</label>
                        <input
                            id="custom-course-id"
                            type="text"
                            value={customCourseId}
                            onChange={(e) => setCustomCourseId(e.target.value)}
                            placeholder="e.g. Python_Level_1"
                            required
                        />
                    </div>
                )}

                <div className="form-group">
                    <label htmlFor="instance-id" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        Instance ID <span className="text-error">*</span>
                        <span title="It is the id used by CodeCombat such as 636609502cd169001fa7ba7c." style={{ cursor: 'help', display: 'flex' }}>
                            <HelpCircle size={14} className="text-muted" />
                        </span>
                    </label>
                    <input
                        id="instance-id"
                        type="text"
                        value={instanceId}
                        onChange={(e) => setInstanceId(e.target.value)}
                        placeholder="e.g. 636609502cd169001fa7ba7c"
                        required
                    />
                </div>

                <div className="modal-actions">
                    <button type="button" className="btn-secondary" onClick={onClose} disabled={loading}>
                        Cancel
                    </button>
                    <button 
                        type="submit" 
                        className="btn-primary" 
                        disabled={loading || !selectedCourseId || (selectedCourseId === 'custom' && !customCourseId.trim()) || !instanceId.trim()}
                    >
                        {loading ? 'Connecting...' : 'Connect Course'}
                    </button>
                </div>
            </form>
        </Modal>
    );
};

export const EnrollStudentModal = ({ 
    isOpen, 
    onClose, 
    onEnroll, 
    availableStudents = [], 
    joinCode, 
    joinUrl, 
    onRegenerateJoinCode, 
    loading 
}) => {
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedStudentId, setSelectedStudentId] = useState('');

    useEffect(() => {
        if (!isOpen) {
            const timer = setTimeout(() => {
                setSearchQuery('');
                setSelectedStudentId('');
            }, 0);
            return () => clearTimeout(timer);
        }
    }, [isOpen]);

    const filteredStudents = availableStudents.filter(student => {
        const query = searchQuery.toLowerCase().trim();
        if (!query) return true;
        const name = (student.nickname || student.username || '').toLowerCase();
        const handle = (student.username || '').toLowerCase();
        return name.includes(query) || handle.includes(query);
    });

    // A selection the search has filtered out is not submitted.
    const visibleSelectedId = filteredStudents.some(s => s.id.toString() === selectedStudentId) ? selectedStudentId : '';

    const handleEnrollSubmit = (e) => {
        e.preventDefault();
        if (!visibleSelectedId) return;
        onEnroll(visibleSelectedId);
    };

    const handleCopyLink = async () => {
        if (!joinCode) return;
        try {
            await navigator.clipboard.writeText(joinUrl || joinCode);
            toast.success('Invite link copied');
        } catch {
            toast.error('Could not copy');
        }
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Invite students">
            <div className="enroll-modal-content">
                {/* Invite Link Section */}
                <div className="enroll-modal-link-section">
                    <div className="enroll-modal-link-label">Invite link</div>
                    <div className="enroll-modal-link-row">
                        <span className="enroll-modal-link-text">{joinUrl || 'No code available'}</span>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <button 
                                type="button"
                                className="regenerate-link-btn"
                                onClick={handleCopyLink}
                                disabled={!joinCode}
                                title="Copy Link"
                                aria-label="Copy Link"
                            >
                                <Copy size={16} />
                            </button>
                            <button 
                                type="button"
                                className="regenerate-link-btn"
                                onClick={onRegenerateJoinCode}
                                disabled={loading}
                                title="Regenerate Join Code"
                                aria-label="Regenerate Join Code"
                            >
                                <RefreshCw size={16} />
                            </button>
                        </div>
                    </div>
                </div>

                {/* Enroll New Student Search and Select */}
                <form onSubmit={handleEnrollSubmit} className="enroll-modal-form">
                    <input 
                        id="student-search-input"
                        type="text" 
                        placeholder="Type a name or email" 
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="enroll-modal-search"
                        aria-label="Search students to enroll"
                    />

                    <div className="enroll-modal-user-list">
                        {filteredStudents.length > 0 ? (
                            filteredStudents.map(student => (
                                <div 
                                    key={student.id} 
                                    className={`enroll-modal-user-row ${selectedStudentId === student.id.toString() ? 'selected' : ''}`}
                                    onClick={() => setSelectedStudentId(student.id.toString())}
                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setSelectedStudentId(student.id.toString()); }}
                                    tabIndex={0}
                                    role="button"
                                    aria-pressed={selectedStudentId === student.id.toString()}
                                    data-testid={`user-row-${student.id}`}
                                >
                                    <SmartImage 
                                        src={student.profile_picture ? getApiUrl(`/user/profile_pictures/${student.profile_picture}`) : ''} 
                                        alt={student.username} 
                                        className="enroll-modal-user-avatar" 
                                        fallbackType="avatar"
                                    />
                                    <div className="enroll-modal-user-info">
                                        <span className="enroll-modal-user-name">
                                            {student.nickname || student.username}
                                        </span>
                                        <span className="enroll-modal-user-handle">
                                            {student.email || student.username}
                                        </span>
                                    </div>
                                </div>
                            ))
                        ) : (
                            <div className="enroll-modal-user-row" style={{ cursor: 'default' }}>
                                <div className="enroll-modal-user-info">
                                    <span className="enroll-modal-user-name">No matching students found</span>
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="enroll-modal-actions">
                        <button type="button" className="enroll-modal-btn-cancel" onClick={onClose} disabled={loading}>
                            Cancel
                        </button>
                        <button 
                            type="submit" 
                            className="enroll-modal-btn-invite"
                            disabled={loading || !visibleSelectedId}
                            name="Enroll Student"
                        >
                            {loading ? 'Enrolling...' : 'Invite'}
                        </button>
                    </div>
                    {/* Hidden select for compatibility if needed, but preferably tests should be updated */}
                    <select 
                        id="student-select-list" 
                        style={{ display: 'none' }} 
                        value={selectedStudentId} 
                        onChange={(e) => setSelectedStudentId(e.target.value)}
                        aria-hidden="true"
                    >
                        <option value=""></option>
                        {filteredStudents.map(s => <option key={s.id} value={s.id.toString()}>{s.username}</option>)}
                    </select>
                </form>
            </div>
        </Modal>
    );
};


