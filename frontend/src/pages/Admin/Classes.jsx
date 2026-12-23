import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Users, Globe, X, MoreVertical, Trash2, GripVertical } from 'lucide-react';
import { showConfirm } from '../../utils/confirm';
import client from '../../api/client';
import toast from 'react-hot-toast';
import adminCache from '../../utils/adminCache';
import { getErrorMessage } from '../../utils/apiError';
import Skeleton, { SkeletonGroup } from '../../components/common/Skeleton';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import useModalA11y from '../../hooks/useModalA11y';
import './Classes.css';
import useDocumentTitle from '../../hooks/useDocumentTitle';

// The classroom order is a per-browser preference kept in localStorage; classrooms missing from it go last.
const applySavedOrder = (items) => {
    try {
        const savedOrder = localStorage.getItem('admin_classes_order');
        if (!savedOrder) return items;
        const idOrder = JSON.parse(savedOrder);
        if (!Array.isArray(idOrder)) return items;
        const map = new Map(items.map(item => [item.id, item]));
        const sorted = [];
        for (const id of idOrder) {
            if (map.has(id)) {
                sorted.push(map.get(id));
                map.delete(id);
            }
        }
        for (const item of map.values()) {
            sorted.push(item);
        }
        return sorted;
    } catch {
        return items;
    }
};

const LanguageSymbol = ({ language }) => {
    const lang = (language || '').toLowerCase();
    if (lang.includes('python')) {
        return (
            <svg viewBox="0 0 24 24" width="18" height="18" xmlns="http://www.w3.org/2000/svg">
                <path fill="#3776AB" d="M14.25.18l.9.2.73.26.59.3.45.32.34.34.25.34.16.33.1.3.04.26.02.2-.01.13V8.5l-.05.63-.13.55-.21.46-.26.38-.3.31-.33.25-.35.19-.35.14-.33.1-.3.07-.26.04-.21.02H8.77l-.69.05-.59.14-.5.22-.41.27-.33.32-.27.35-.2.36-.15.37-.1.35-.07.32-.04.27-.02.21v3.06H3.17l-.21-.03-.28-.07-.32-.12-.35-.18-.36-.26-.36-.36-.35-.46-.32-.59-.28-.73-.21-.88-.14-1.05-.05-1.23-.02-1.43v-2l.02-1.43.05-1.24.14-1.06.21-.89.28-.73.32-.59.35-.46.36-.36.36-.26.35-.18.32-.12.28-.07.21-.03h3.06v-3.06l.02-.21.04-.27.07-.32.1-.35.15-.37.2-.36.27-.35-.33-.32.41-.27.5-.22.59-.14.69-.05h5.45zM12.03 1.54a1.47 1.47 0 1 0 0 2.94 1.47 1.47 0 0 0 0-2.94z" />
                <path fill="#FFD43B" d="M9.75 23.82l-.9-.2-.73-.26-.59-.3-.45-.32-.34-.34-.25-.34-.16-.33-.1-.3-.04-.26-.02-.2.01-.13V15.5l.05-.63.13-.55.21-.46.26-.38.3-.31.33-.25.35-.19.35-.14.33-.1.3-.07.26-.04.21-.02h5.45l.69-.05.59-.14.5-.22.41-.27.33-.32.27-.35.2-.36.15-.37.1-.35.07-.32.04-.27.02-.21v-3.06h3.06l.21.03.28.07.32.12.35.18.36.26.36.36.35.46.32.59.28.73.21.88.14 1.05.05 1.23.02 1.43v2l-.02 1.43-.05 1.24-.14 1.06-.21.89-.28.73-.32.59-.35.46-.36.36-.36.26-.35.18-.32.12-.28.07-.21.03h-3.06v3.06l-.02.21-.04.27-.07.32-.1.35-.15.37-.2.36-.27.35-.33.32-.41.27-.5.22-.59.14-.69.05h-5.45zM11.97 19.52a1.47 1.47 0 1 0 0 2.94 1.47 1.47 0 0 0 0-2.94z" />
            </svg>
        );
    }
    if (lang.includes('javascript') || lang.includes('js')) {
        return (
            <svg viewBox="0 0 24 24" width="18" height="18" xmlns="http://www.w3.org/2000/svg">
                <path fill="#F7DF1E" d="M0 0h24v24H0V0z" />
                <path fill="#000000" d="M22.012 18.2c-.136 1.451-1.359 4.161-5.12 4.161-2.969 0-5.118-1.503-6.046-3.136l2.956-1.921c.642 1.038 1.705 1.93 3.01 1.93 1.216 0 2.062-.518 2.062-1.396 0-.961-.716-1.35-2.616-2.094-2.836-.983-5.221-2.327-5.221-5.385 0-3.048 2.37-5.32 5.568-5.32 2.658 0 4.609 1.26 5.516 3.167l-2.733 1.789c-.662-1.127-1.533-1.782-2.775-1.782-1.2 0-1.879.626-1.879 1.341 0 .97.808 1.282 2.709 1.966 3.125 1.134 4.707 2.614 4.569 5.38zM11.746 16.969C11.746 20.354 10.372 22.36 6.84 22.36 4.39 22.36 2.32 21.05 1.34 19.16l2.813-1.802c.575 1.01 1.554 1.761 2.766 1.761 1.053 0 1.942-.518 1.942-2.12V5.05h3.18v11.919z" />
            </svg>
        );
    }
    if (lang.includes('c++') || lang.includes('cpp')) {
        return (
            <svg viewBox="0 0 24 24" width="18" height="18" xmlns="http://www.w3.org/2000/svg">
                <path fill="#00599C" d="M22.25 4.34a2 2 0 0 0-1-1.74l-8.25-4.76a2 2 0 0 0-2 0L2.75 2.6a2 2 0 0 0-1 1.74v9.52a2 2 0 0 0 1 1.74l8.25 4.76a2 2 0 0 0 2 0l8.25-4.76a2 2 0 0 0 1-1.74zm-8.8 8.16h-1.5v1.5h-1.24v-1.5h-1.5v-1.24h1.5v-1.5h1.24v1.5h1.5zm-5.74-3h1.24v1.5h1.5v1.24h-1.5v1.5H7.71v-1.5h-1.5v-1.24h1.5z" />
                <path fill="#004482" d="M2.75 12.12v9.28a2 2 0 0 0 1 1.74l8.25 4.76a2 2 0 0 0 2 0l8.25-4.76a2 2 0 0 0 1-1.74v-9.28l-10.25 5.91zM13.45 12.5h-1.24v1.5h-1.5v-1.24h-1.5v-1.5h1.5v-1.24h1.24v1.24h1.5z" />
                <path fill="#FFF" d="M12.92 11.26a4.23 4.23 0 0 0-3.32-3.35 4.19 4.19 0 0 0-4.8 2.76A4.2 4.2 0 0 0 7.55 15a4.23 4.23 0 0 0 3.32 3.35 4.19 4.19 0 0 0 4.8-2.76l-1.3-.46a2.82 2.82 0 0 1-3.23 1.83 2.8 2.8 0 0 1-1.84-1.84 2.82 2.82 0 0 1 1.83-3.23 2.8 2.8 0 0 1 3.23 1.84z" />
            </svg>
        );
    }
    return <Globe size={18} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />;
};

const ClassCardMenu = ({ classroom, onDelete }) => {
    const [isOpen, setIsOpen] = useState(false);
    const menuRef = React.useRef(null);

    useEffect(() => {
        const handleClickOutside = (event) => {
            if (menuRef.current && !menuRef.current.contains(event.target)) {
                setIsOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    return (
        <div className="kebab-menu-container" ref={menuRef} style={{ position: 'relative' }}>
            <button
                type="button"
                data-testid="kebab-trigger" className={`action-btn kebab-trigger ${isOpen ? 'active' : ''}`}
                onClick={(e) => { e.stopPropagation(); setIsOpen(!isOpen); }}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '4px', color: 'white' }}
                aria-label="Classroom options"
            >
                <MoreVertical size={18} />
            </button>
            {isOpen && (
                <div className="kebab-dropdown" style={{ position: 'absolute', right: 0, top: '100%', zIndex: 10, background: 'var(--bg-primary, white)', border: '1px solid var(--border-subtle, #e2e8f0)', borderRadius: '6px', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)', minWidth: '150px', padding: '4px' }}>
                    <button
                        type="button"
                        className="kebab-item"
                        style={{ display: 'flex', alignItems: 'center', width: '100%', padding: '8px 12px', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text-danger, #dc2626)', fontSize: '0.85rem', borderRadius: '4px', fontWeight: '500' }}
                        onClick={(e) => { e.stopPropagation(); setIsOpen(false); onDelete(classroom); }}
                        // eslint-disable-next-line
                        onMouseOver={(e) => e.currentTarget.style.background = 'var(--bg-secondary, #f1f5f9)'}
                        // eslint-disable-next-line
                        onMouseOut={(e) => e.currentTarget.style.background = 'transparent'}
                    >
                        <Trash2 size={14} style={{ marginRight: '8px' }} /> Delete Class
                    </button>
                </div>
            )}
        </div>
    );
};

const Classes = () => {
    useDocumentTitle('Classes · Admin');
    const navigate = useNavigate();
    const cachedClassrooms = adminCache.get('admin_classes');
    const [classrooms, setClassrooms] = useState(() => cachedClassrooms ? applySavedOrder(cachedClassrooms) : []);
    const [isLoading, setIsLoading] = useState(() => !cachedClassrooms);
    const [loadFailed, setLoadFailed] = useState(false);

    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [newId, setNewId] = useState('');
    const [newName, setNewName] = useState('');
    const [newLanguage, setNewLanguage] = useState('Python');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const createModalRef = React.useRef(null);

    // Escape closes the dialog, Tab stays inside it, and focus returns to Add Classroom afterwards
    useModalA11y({ isOpen: isCreateModalOpen, onClose: () => setIsCreateModalOpen(false), containerRef: createModalRef });

    const dragItem = useRef(null);
    const dragOverItem = useRef(null);
    const isDraggingRef = useRef(false);
    const droppedRef = useRef(false);
    const [draggedIndex, setDraggedIndex] = useState(null);
    const [dragOverIndex, setDragOverIndex] = useState(null);


    // dragend also fires for a cancelled drag, so only a drop onto a card reorders
    const handleSort = useCallback(() => {
        const from = dragItem.current;
        const to = dragOverItem.current;
        const wasDropped = droppedRef.current;
        droppedRef.current = false;
        dragItem.current = null;
        dragOverItem.current = null;
        setDraggedIndex(null);
        setDragOverIndex(null);
        setTimeout(() => {
            isDraggingRef.current = false;
        }, 50);

        if (!wasDropped || from === null || to === null || from === to) {
            return;
        }

        setClassrooms(prev => {
            const items = [...prev];
            const [movedItem] = items.splice(from, 1);
            items.splice(to, 0, movedItem);
            try {
                localStorage.setItem('admin_classes_order', JSON.stringify(items.map(c => c.id)));
            } catch (e) {
                console.error('Failed to save classroom order to localStorage', e);
            }
            adminCache.invalidate('admin_classes');
            return items;
        });
    }, []);

    const handleMoveCard = useCallback((index, direction) => {
        setClassrooms(prev => {
            const targetIndex = index + direction;
            if (targetIndex < 0 || targetIndex >= prev.length) return prev;
            const items = [...prev];
            const [movedItem] = items.splice(index, 1);
            items.splice(targetIndex, 0, movedItem);
            try {
                localStorage.setItem('admin_classes_order', JSON.stringify(items.map(c => c.id)));
            } catch (e) {
                console.error('Failed to save classroom order to localStorage', e);
            }
            adminCache.invalidate('admin_classes');
            return items;
        });
    }, []);

    const fetchClassrooms = useCallback(async () => {
        try {
            const response = await client.get('/api/admin/classrooms');
            const fetched = response.data.data?.classrooms || response.data.classrooms || [];
            adminCache.set('admin_classes', fetched);
            setClassrooms(applySavedOrder(fetched));
            setLoadFailed(false);
        } catch (error) {
            console.error('Error fetching classrooms:', error);
            toast.error('Failed to load classrooms list.');
            setLoadFailed(true);
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchClassrooms();
    }, [fetchClassrooms]);

    const handleDeleteClassroom = async (classroom) => {
        if (!await showConfirm(`WARNING: Are you sure you want to delete classroom "${classroom.name}"? Deleting a classroom removes the classroom instance. Students remain active users in the system but will be unlinked from this group. This cannot be undone.`, { title: 'Delete Classroom', destructive: true })) {
            return;
        }
        try {
            const res = await client.delete(`/api/admin/classrooms/${encodeURIComponent(classroom.id)}`);
            if (res.data.success) {
                adminCache.invalidate('admin_classes');
                toast.success(res.data.message || 'Classroom deleted successfully');
                fetchClassrooms();
            }
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to delete classroom.'));
        }
    };

    const handleCreateClassroom = async (e) => {
        e.preventDefault();
        if (!newId.trim() || !newName.trim() || !newLanguage.trim()) {
            toast.error('Classroom ID, Name, and Language are required.');
            return;
        }

        // The ID is part of the class page's address and API paths
        if (!/^[A-Za-z0-9_-]+$/.test(newId.trim())) {
            toast.error('Classroom ID: letters, numbers, _ and - only.');
            return;
        }

        setIsSubmitting(true);
        try {
            await client.post('/api/admin/crud/classroom', {
                id: newId.trim(),
                name: newName.trim(),
                language: newLanguage.trim()
            });

            adminCache.invalidate('admin_classes');
            setIsCreateModalOpen(false);
            setNewId('');
            setNewName('');
            setNewLanguage('Python');
            fetchClassrooms();
        } catch (error) {
            console.error('Failed to create classroom:', error);
            toast.error(getErrorMessage(error, 'Failed to create classroom.'));
        } finally {
            setIsSubmitting(false);
        }
    };

    if (isLoading) return (
        <SkeletonGroup label="Loading classes…" data-testid="admin-classes-page" className="admin-classes-page">
            <header className="page-header">
                <Skeleton height="40px" width="300px" className="skeleton-title" />
                <Skeleton height="20px" width="500px" />
            </header>
            <div className="classes-grid-container">
                <div className="classes-grid">
                    {[1, 2, 3, 4, 5, 6].map(i => (
                        <div key={i} data-testid="class-card" className="class-card" style={{ padding: 0 }}>
                            <Skeleton height="100px" borderRadius="12px 12px 0 0" />
                            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                <Skeleton height="20px" width="60%" />
                                <Skeleton height="20px" width="40%" />
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </SkeletonGroup>
    );

    return (
        <div data-testid="admin-classes-page" className="admin-classes-page">
            <AdminPageHeader title="Classroom Directory">
                <div className="header-actions-group">
                    <button
                        className="primary-btn"
                        onClick={() => setIsCreateModalOpen(true)}
                        aria-label="Add new classroom"
                    >
                        <Plus size={18} aria-hidden="true" /> Add Classroom
                    </button>
                </div>
            </AdminPageHeader>

            <div className="classes-grid-container">

                {classrooms.length > 0 ? (
                    <div className="classes-grid" aria-label="Classroom Directory Grid">
                        {classrooms.map((c, index) => (
                            // The title link is the keyboard path; the card click is for the mouse
                            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                            <div
                                data-testid="class-card"
                                className={`class-card ${draggedIndex === index ? 'is-dragging' : ''} ${dragOverIndex === index ? 'drag-over' : ''}`}
                                key={c.id}
                                draggable
                                onDragStart={(e) => {
                                    isDraggingRef.current = true;
                                    droppedRef.current = false;
                                    dragItem.current = index;
                                    setDraggedIndex(index);
                                    if (e.dataTransfer) {
                                        e.dataTransfer.effectAllowed = 'move';
                                        e.dataTransfer.setData('text/plain', String(index));
                                    }
                                }}
                                onDragEnter={() => {
                                    dragOverItem.current = index;
                                    setDragOverIndex(index);
                                }}
                                onDragOver={(e) => {
                                    e.preventDefault();
                                    if (e.dataTransfer) {
                                        e.dataTransfer.dropEffect = 'move';
                                    }
                                }}
                                onDrop={(e) => {
                                    e.preventDefault();
                                    droppedRef.current = true;
                                }}
                                onDragEnd={handleSort}
                                onClick={() => {
                                    if (isDraggingRef.current) return;
                                    navigate(`/admin/classes/${encodeURIComponent(c.id)}`);
                                }}
                            >
                                <div data-testid="class-card" className="class-card-header">
                                    <div
                                        data-testid="class-card-drag-handle"
                                        className="class-card-drag-handle"
                                        role="button"
                                        tabIndex={0}
                                        aria-label={`Reorder ${c.name}. Press left or right arrow to move.`}
                                        title="Drag or use arrow keys to reorder"
                                        onClick={(e) => e.stopPropagation()}
                                        onKeyDown={(e) => {
                                            if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                handleMoveCard(index, -1);
                                            } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                handleMoveCard(index, 1);
                                            }
                                        }}
                                    >
                                        <GripVertical size={18} />
                                    </div>
                                    <div style={{ position: 'absolute', top: '12px', right: '12px', zIndex: 5 }}>
                                        <ClassCardMenu classroom={c} onDelete={handleDeleteClassroom} />
                                    </div>
                                    <Link
                                        to={`/admin/classes/${encodeURIComponent(c.id)}`}
                                        data-testid="class-card" className="class-card-title-link"
                                        onClick={(e) => {
                                            if (isDraggingRef.current) e.preventDefault();
                                            e.stopPropagation();
                                        }}
                                        draggable={false}
                                        aria-label={`Manage classroom ${c.name}`}
                                    >
                                        {c.name}
                                    </Link>
                                </div>
                                <div data-testid="class-card" className="class-card-body">
                                    <div data-testid="class-card" className="class-card-detail" title={c.language || 'Language'}>
                                        <LanguageSymbol language={c.language} />
                                    </div>
                                    <div data-testid="class-card" className="class-card-detail" title={`${c.student_count || 0} Students`}>
                                        <Users size={18} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
                                        <span>{c.student_count || 0}</span>
                                    </div>
                                </div>
                                <div data-testid="class-card" className="class-card-actions">
                                </div>
                            </div>
                        ))}
                    </div>
                ) : loadFailed ? (
                    <div className="empty-state" role="alert" style={{ padding: '2rem', textAlign: 'center', background: 'white', borderRadius: '12px', border: '1px solid var(--border-subtle, #e2e8f0)' }}>
                        <p style={{ margin: '0 0 1rem' }}>Failed to load classrooms.</p>
                        <button type="button" className="secondary-btn" onClick={fetchClassrooms}>Retry</button>
                    </div>
                ) : (
                    <div className="empty-state" style={{ padding: '2rem', textAlign: 'center', background: 'white', borderRadius: '12px', border: '1px solid var(--border-subtle, #e2e8f0)' }}>
                        No classrooms found.
                    </div>
                )}
            </div>

            {isCreateModalOpen && (
                <div data-testid="modal-overlay" className="modal-overlay" ref={createModalRef} tabIndex={-1} role="dialog" aria-labelledby="modal-title-create-classroom" aria-modal="true">
                    <div className="modal-card">
                        <div className="modal-header">
                            <h3 id="modal-title-create-classroom">Create New Classroom</h3>
                            <button
                                type="button"
                                className="close-btn"
                                onClick={() => setIsCreateModalOpen(false)}
                                aria-label="Close modal"
                            >
                                <X size={20} aria-hidden="true" />
                            </button>
                        </div>
                        <form onSubmit={handleCreateClassroom} className="modal-form">
                            <div className="form-group">
                                <label htmlFor="new-class-id">Classroom ID (Unique Identifier)</label>
                                <input
                                    type="text"
                                    id="new-class-id"
                                    data-autofocus
                                    value={newId}
                                    onChange={(e) => setNewId(e.target.value)}
                                    placeholder="e.g. PY101_SPRING"
                                    required
                                />
                            </div>

                            <div className="form-group">
                                <label htmlFor="new-class-name">Classroom Name</label>
                                <input
                                    type="text"
                                    id="new-class-name"
                                    value={newName}
                                    onChange={(e) => setNewName(e.target.value)}
                                    placeholder="e.g. Python Beginners 101"
                                    required
                                />
                            </div>

                            <div className="form-group">
                                <label htmlFor="new-class-lang">Language</label>
                                <input
                                    type="text"
                                    id="new-class-lang"
                                    value={newLanguage}
                                    onChange={(e) => setNewLanguage(e.target.value)}
                                    placeholder="e.g. Python, Scratch, JavaScript"
                                    required
                                />
                            </div>

                            <div className="modal-footer">
                                <button
                                    type="button"
                                    className="secondary-btn"
                                    onClick={() => setIsCreateModalOpen(false)}
                                    disabled={isSubmitting}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="primary-btn"
                                    disabled={isSubmitting}
                                >
                                    {isSubmitting ? 'Creating...' : 'Create Classroom'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Classes;
