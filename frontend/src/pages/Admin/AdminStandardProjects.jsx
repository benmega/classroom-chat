import React, { useState, useEffect, useRef } from 'react';
import client from '../../api/client';
import { showConfirm } from '../../utils/confirm';
import toast from 'react-hot-toast';
import adminCache from '../../utils/adminCache';
import { getErrorMessage } from '../../utils/apiError';
import { Plus, Edit, X, BookOpen } from 'lucide-react';
import { cssUrl, formatStaticUrl } from '../../utils/formatters';
import Modal from '../../components/common/Modal';
import ImageUpload from '../../components/common/ImageUpload';
import { ALIGNED_NODES } from '../../constants/courseProgress';
import useFocusAfterRemoval from '../../hooks/useFocusAfterRemoval';
import './AdminStandardProjects.css';

const BLANK_FORM = {
    name: '', description: '', chapter: '', link: '', github_link: '', 
    video_url: '', code_snippet: '', image_url: '', icon_url: '',
    difficulty: 'Intermediate', concepts: '', goals: '', project_type: 'code'
};

const AdminStandardProjects = () => {
    const cachedProjects = adminCache.get('admin_standard_projects');
    const [projects, setProjects] = useState(() => cachedProjects || []);
    const [isLoading, setIsLoading] = useState(() => !cachedProjects);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [editingProject, setEditingProject] = useState(null);
    const [loadFailed, setLoadFailed] = useState(false);
    
    const [form, setForm] = useState(BLANK_FORM);
    // What the form held when the modal opened, to tell whether closing would drop edits
    const [openedForm, setOpenedForm] = useState(BLANK_FORM);

    // A deleted card is removed along with the button that had focus
    const gridRef = useRef(null);
    const addButtonRef = useRef(null);
    const keepFocus = useFocusAfterRemoval(gridRef, () => addButtonRef.current);

    useEffect(() => {
        fetchProjects();
    }, []);

    // Refreshes the grid in place; only the first load and a retry show the loading line
    const fetchProjects = async () => {
        setLoadFailed(false);

        try {
            const res = await client.get('/api/project-templates');
            const data = res.data;
            const projectList = 
                data?.data?.templates || 
                data?.templates || {};
            const list = Object.values(projectList);
            setProjects(list);
            adminCache.set('admin_standard_projects', list);
        } catch (error) {
            console.error('Failed to load standard projects:', error);
            toast.error('Failed to load standard projects.');
            setLoadFailed(true);
        } finally {
            setIsLoading(false);
        }
    };

    const openModal = (project = null) => {
        if (project) {
            setEditingProject(project);
            const next = {
                name: project.name || '',
                description: project.description || '',
                chapter: project.chapter || '',
                link: project.link || '',
                github_link: project.github_link || '',
                video_url: project.video_url || '',
                code_snippet: project.code_snippet || '',
                image_url: project.image_url || '',
                icon_url: project.icon_url || '',
                difficulty: project.difficulty || 'Intermediate',
                concepts: Array.isArray(project.concepts) ? project.concepts.join(', ') : (project.concepts || ''),
                goals: Array.isArray(project.goals) ? project.goals.join('\n') : (project.goals || ''),
                // A template list cached before project types existed has no project_type.
                project_type: project.project_type || 'code'
            };
            setForm(next);
            setOpenedForm(next);
        } else {
            setEditingProject(null);
            setForm(BLANK_FORM);
            setOpenedForm(BLANK_FORM);
        }
        setIsModalOpen(true);
    };

    const closeModal = () => {
        setIsModalOpen(false);
    };

    const requestClose = async () => {
        // A save in flight still needs the form: it closes the modal itself, or leaves the edits to retry
        if (isSubmitting) return;
        const dirty = Object.keys(form).some(key => form[key] !== openedForm[key]);
        if (dirty && !await showConfirm('Discard your changes?', { title: 'Unsaved changes', destructive: true })) return;
        closeModal();
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!form.name.trim()) {
            toast.error('Project Name is required.');
            return;
        }

        setIsSubmitting(true);
        const submitData = {
            ...form,
            concepts: form.concepts ? form.concepts.split(',').map(s => s.trim()).filter(Boolean) : [],
            goals: form.goals ? form.goals.split('\n').map(s => s.trim()).filter(Boolean) : []
        };
        try {
            if (editingProject) {
                const res = await client.put(`/api/project-templates/${editingProject.id}`, submitData);
                if (res.data.status === 'success' || res.data.message) {
                    adminCache.invalidate('admin_standard_projects');
                    closeModal();
                    fetchProjects();
                }
            } else {
                const res = await client.post('/api/project-templates', submitData);
                if (res.data.status === 'success' || res.data.message) {
                    adminCache.invalidate('admin_standard_projects');
                    closeModal();
                    fetchProjects();
                }
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Action failed.'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async (id, name) => {
        if (!await showConfirm(`Are you sure you want to delete "${name}"?`, { title: 'Delete Project', destructive: true })) return;
        
        try {
            const res = await client.delete(`/api/project-templates/${id}`);
            if (res.data.status === 'success' || res.data.message) {
                adminCache.invalidate('admin_standard_projects');
                keepFocus(id);
                setProjects(prev => prev.filter(p => p.id !== id));
                fetchProjects();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to delete standard project.'));
        }
    };

    return (
        <div className="admin-standard-projects-page">
            <div className="d-flex justify-end mb-1-5rem">
                <button ref={addButtonRef} className="primary-btn" onClick={() => openModal()}>
                    <Plus size={18} /> Add Project
                </button>
            </div>

            {isLoading ? (
                <div className="card p-2rem text-center text-muted" role="status">Loading...</div>
            ) : (
                <div className="card" style={{ padding: '24px' }}>
                    <div className="projects-grid" ref={gridRef}>
                        {projects.map(p => (
                            // The open button and the remove button are siblings: a button inside a button is not valid
                            <div key={p.id} className="project-card" data-focus-key={p.id}>
                                <button
                                    type="button"
                                    className="project-card-open"
                                    onClick={() => openModal(p)}
                                >
                                    <span
                                        className="project-card-header"
                                        style={{
                                            backgroundImage: cssUrl(p.image_url),
                                            backgroundColor: p.image_url ? 'transparent' : 'var(--blue-600)'
                                        }}
                                    >
                                        {!p.image_url && <BookOpen size={48} aria-hidden="true" />}
                                        {p.icon_url && (
                                            <span className="project-card-icon-badge" title="Project Icon">
                                                <img src={formatStaticUrl(p.icon_url)} alt="" />
                                            </span>
                                        )}
                                    </span>
                                    <span className="project-card-body">
                                        <span className="project-card-title-row">
                                            <span className="project-card-title" title={p.name}>
                                                {p.name}
                                            </span>
                                            {p.project_type === '3d' && (
                                                <span className="project-type-tag" title="3D model project">3D</span>
                                            )}
                                        </span>
                                        <span className="project-card-desc">
                                            {p.description || "No description provided."}
                                        </span>
                                    </span>
                                </button>
                                <button
                                    type="button"
                                    className="project-remove-btn"
                                    onClick={() => handleDelete(p.id, p.name)}
                                    title="Delete Project"
                                    aria-label={`Delete project ${p.name}`}
                                >
                                    <X size={14} aria-hidden="true" />
                                </button>
                            </div>
                        ))}
                        {projects.length === 0 && (
                            <div className="empty-state text-muted" style={{ width: '100%', textAlign: 'center', padding: '20px' }}>
                                {loadFailed ? (
                                    <>
                                        Failed to load standard projects.{' '}
                                        <button type="button" className="secondary-btn" onClick={() => { setIsLoading(true); fetchProjects(); }}>Retry</button>
                                    </>
                                ) : 'No standard projects found.'}
                            </div>
                        )}
                    </div>
                </div>
            )}

            <Modal isOpen={isModalOpen} onClose={requestClose} title={editingProject ? 'Edit Standard Project' : 'Add Standard Project'} maxWidth="760px">
                <form onSubmit={handleSubmit} className="admin-form standard-project-form">
                    <div className="standard-project-form-row standard-project-name-row">
                        <div className="form-group">
                            <label htmlFor="input-155">Project Name <span className="text-error">*</span></label>
                            <input id="input-155"
                                type="text"
                                required
                                value={form.name}
                                onChange={e => setForm({...form, name: e.target.value})}
                                placeholder="e.g. Text-Based Adventure"
                            />
                        </div>
                        <div className="form-group">
                            <label htmlFor="input-project-type">Project type</label>
                            <select id="input-project-type"
                                className="admin-select"
                                value={form.project_type}
                                onChange={e => setForm({...form, project_type: e.target.value})}
                            >
                                <option value="code">Code project</option>
                                <option value="3d">3D model</option>
                            </select>
                        </div>
                    </div>
                    <div className="standard-project-form-row">
                        <div className="form-group">
                            <label htmlFor="input-chapter">Chapter Mapping</label>
                            <select id="input-chapter"
                                className="admin-select"
                                value={form.chapter}
                                onChange={e => setForm({...form, chapter: e.target.value})}
                            >
                                <option value="">Select a chapter...</option>
                                {ALIGNED_NODES.map(node => (
                                    <option key={node.id} value={node.title}>{node.title}</option>
                                ))}
                            </select>
                        </div>
                        <div className="form-group">
                            <label htmlFor="input-difficulty">Difficulty</label>
                            <select id="input-difficulty"
                                className="admin-select"
                                value={form.difficulty}
                                onChange={e => setForm({...form, difficulty: e.target.value})}
                            >
                                <option value="Beginner">Beginner</option>
                                <option value="Intermediate">Intermediate</option>
                                <option value="Advanced">Advanced</option>
                            </select>
                        </div>
                    </div>
                    <div className="standard-project-form-row">
                        <div className="form-group standard-project-image-group">
                            <ImageUpload
                                uploadUrl="/api/project-templates/upload-image"
                                fieldName="file"
                                initialImage={form.image_url}
                                onUploadSuccess={({ new_url }) => setForm(prev => ({ ...prev, image_url: new_url }))}
                                onRemove={() => setForm(prev => ({ ...prev, image_url: '' }))}
                                label="Thumbnail Image"
                                secondaryLabel="PNG, JPG, WebP or GIF (max. 10MB)"
                            />
                            <div className="image-url-secondary">
                                <label htmlFor="input-thumbnail-url" className="image-url-label">
                                    Or Direct Image URL
                                </label>
                                <input 
                                    id="input-thumbnail-url"
                                    type="text" 
                                    value={form.image_url} 
                                    onChange={e => setForm({...form, image_url: e.target.value})} 
                                    placeholder="e.g. https://... or /images/..."
                                    className="admin-input-subtle"
                                />
                            </div>
                        </div>
                        <div className="form-group standard-project-image-group">
                            <ImageUpload
                                uploadUrl="/api/project-templates/upload-image"
                                fieldName="file"
                                initialImage={form.icon_url}
                                onUploadSuccess={({ new_url }) => setForm(prev => ({ ...prev, icon_url: new_url }))}
                                onRemove={() => setForm(prev => ({ ...prev, icon_url: '' }))}
                                label="Project Icon"
                                secondaryLabel="Square icon (PNG, JPG, WebP, SVG)"
                                uploadText="Click to upload icon or drag and drop"
                            />
                            <div className="image-url-secondary">
                                <label htmlFor="input-icon-url" className="image-url-label">
                                    Or Direct Icon URL
                                </label>
                                <input 
                                    id="input-icon-url"
                                    type="text" 
                                    value={form.icon_url} 
                                    onChange={e => setForm({...form, icon_url: e.target.value})} 
                                    placeholder="e.g. https://... or /images/..."
                                    className="admin-input-subtle"
                                />
                            </div>
                        </div>
                    </div>
                    <div className="standard-project-form-row">
                        <div className="form-group">
                            <label htmlFor="input-concepts">Concepts Covered</label>
                            <input id="input-concepts"
                                type="text"
                                value={form.concepts}
                                onChange={e => setForm({...form, concepts: e.target.value})}
                                placeholder="e.g. Variables, Loops, Conditionals (comma-separated)"
                            />
                        </div>
                    </div>
                    <div className="standard-project-form-row">
                        <div className="form-group">
                            <label htmlFor="input-165">Description</label>
                            <textarea id="input-165"
                                value={form.description}
                                onChange={e => setForm({...form, description: e.target.value})}
                                rows="3"
                                placeholder="Description template..."
                            />
                        </div>
                        <div className="form-group">
                            <label htmlFor="input-goals">What You Will Learn (Goals)</label>
                            <textarea id="input-goals"
                                value={form.goals}
                                onChange={e => setForm({...form, goals: e.target.value})}
                                rows="3"
                                placeholder="e.g. Create a branching story structure... (one per line)"
                            />
                        </div>
                    </div>

                    <div className="modal-actions mt-1-5rem d-flex justify-end gap-md">
                        <button type="button" className="btn-secondary" onClick={requestClose} disabled={isSubmitting}>Cancel</button>
                        <button type="submit" className="btn-primary" disabled={isSubmitting}>
                            {isSubmitting ? 'Saving...' : 'Save Template'}
                        </button>
                    </div>
                </form>
            </Modal>
        </div>
    );
};

export default AdminStandardProjects;

