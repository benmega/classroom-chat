import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Save, LayoutTemplate, ImageIcon, Code, User, Search, XCircle, Play, CheckCircle, ExternalLink } from 'lucide-react';
import client from '../../api/client';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../utils/apiError';
import SmartImage from '../../components/common/SmartImage';
import { formatStaticUrl } from '../../utils/formatters';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import '../User/ManageProject.css'; // Reuse ManageProject styles for the split layout
import './AdminAssignProject.css';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMediaQuery from '../../hooks/useMediaQuery';

const AdminAssignProject = () => {
    useDocumentTitle('Assign project · Admin');
    const navigate = useNavigate();
    const isPhone = useMediaQuery('(max-width: 800px)');
    
    const [activeTab, setActiveTab] = useState('core');
    const [isSubmitting, setIsSubmitting] = useState(false);
    

    const [assignForm, setAssignForm] = useState({
        name: '',
        description: '',
        link: '',
        github_link: '',
        video_url: '',
        code_snippet: '',
        image_url: '',
        project_type: 'code',
        template_id: null
    });


    const [standardProjects, setStandardProjects] = useState([]);


    const [userSearchQuery, setUserSearchQuery] = useState('');
    const [userSearchResults, setUserSearchResults] = useState([]);
    const [isSearchingUsers, setIsSearchingUsers] = useState(false);
    // Outcome of the last finished search: { query, failed }
    const [searchOutcome, setSearchOutcome] = useState(null);
    const [selectedUser, setSelectedUser] = useState(null);

    // Picking or clearing a student unmounts the focused control, so focus is handed to the one that follows it
    const searchInputRef = useRef(null);
    const templateSelectRef = useRef(null);
    const moveFocusRef = useRef(false);

    useEffect(() => {
        if (!moveFocusRef.current) return;
        moveFocusRef.current = false;
        (selectedUser ? templateSelectRef : searchInputRef).current?.focus();
    }, [selectedUser]);

    useEffect(() => {
        const fetchStandardProjects = async () => {
            try {
                const res = await client.get('/api/project-templates');
                const data = res.data;
                const projectList = 
                    data?.data?.templates || 
                    data?.templates || {};
                setStandardProjects(Object.values(projectList));
            } catch (e) {
                console.error('Failed to load standard projects', e);
            }
        };
        fetchStandardProjects();
    }, []);

    // User Search Effect
    useEffect(() => {
        if (userSearchQuery.trim().length >= 2) {
            // A response only counts while this effect is still the current one.
            let stale = false;
            const delayDebounceFn = setTimeout(async () => {
                setIsSearchingUsers(true);
                try {
                    const response = await client.get(`/api/admin/users?role=student&search=${encodeURIComponent(userSearchQuery)}&per_page=10`);
                    if (stale) return;
                    setUserSearchResults(response.data.users || []);
                    setSearchOutcome({ query: userSearchQuery, failed: false });
                } catch {
                    if (stale) return;
                    setUserSearchResults([]);
                    setSearchOutcome({ query: userSearchQuery, failed: true });
                } finally {
                    if (!stale) setIsSearchingUsers(false);
                }
            }, 300);
            return () => {
                stale = true;
                clearTimeout(delayDebounceFn);
            };
        } else {
            setUserSearchResults([]);
            setSearchOutcome(null);
            setIsSearchingUsers(false);
        }
    }, [userSearchQuery]);

    const handleInputChange = (e) => {
        const { name, value } = e.target;
        setAssignForm(prev => ({ ...prev, [name]: value }));
    };

    const adjustTextareaHeight = (element) => {
        element.style.height = 'auto';
        element.style.height = (element.scrollHeight) + 'px';
    };

    const handleAssignProject = async (e) => {
        e.preventDefault();
        if (!selectedUser) {
            setActiveTab('core');
            toast.error('Please select a student.');
            return;
        }
        if (!assignForm.name.trim()) {
            setActiveTab('core');
            toast.error('Project Name is required.');
            return;
        }

        setIsSubmitting(true);
        try {
            const payload = { ...assignForm, user_id: selectedUser.id };
            const response = await client.post('/api/admin/assign-project', payload);
            if (response.data.status === 'success') {
                toast.success(`Project assigned to ${selectedUser.nickname || selectedUser.username}.`);
                navigate('/admin/to-review');
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to assign project.'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const noMatch = searchOutcome && userSearchResults.length === 0 && searchOutcome.query === userSearchQuery;

    return (
        <div className="admin-projects-page h-100 d-flex-col">
            <AdminPageHeader title="Assign Project" />
            
            <div className="manage-project-page split-layout flex-1 m-0">
                <div className="editor-pane">
                    <div className="tab-navigation">
                        <button 
                            type="button"
                            className={`tab-btn ${activeTab === 'core' ? 'active' : ''}`}
                            onClick={() => setActiveTab('core')}
                        >
                            <LayoutTemplate size={16} /> Core Info
                        </button>
                        <button 
                            type="button"
                            className={`tab-btn ${activeTab === 'media' ? 'active' : ''}`}
                            onClick={() => setActiveTab('media')}
                        >
                            <ImageIcon size={16} /> Media & Links
                        </button>
                        <button 
                            type="button"
                            className={`tab-btn ${activeTab === 'code' ? 'active' : ''}`}
                            onClick={() => setActiveTab('code')}
                        >
                            <Code size={16} /> Code Showcase
                        </button>
                    </div>

                    <form onSubmit={handleAssignProject} className="project-editor-form">
                        <div className="tab-content">
                            {activeTab === 'core' && (
                                <section className="form-section fade-in">
                                    <div className="form-group user-search-group">
                                        <label htmlFor="input-148">Assign to Student *</label>
                                        {!selectedUser ? (
                                            <>
                                                <div className="search-input-wrapper search-input-wrapper-styled">
                                                    <Search size={18} className="text-muted" />
                                                    <input id="input-148"
                                                        ref={searchInputRef}
                                                        type="text"
                                                        placeholder={isPhone ? 'Type to search' : 'Type to search by username or nickname...'} 
                                                        value={userSearchQuery}
                                                        onChange={(e) => setUserSearchQuery(e.target.value)}
                                                        className="search-input-field-styled"
                                                    />
                                                    {isSearchingUsers && <div className="spinner-small" />}
                                                </div>
                                                {userSearchResults.length > 0 && (
                                                    <div className="search-results-dropdown aap-dropdown">
                                                        {userSearchResults.map(u => (
                                                            <div role="button" tabIndex={0} 
                                                                key={u.id} 
                                                                className="search-result-item"
                                                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => {
                                                                    moveFocusRef.current = true;
                                                                    setSelectedUser(u);
                                                                    setUserSearchQuery('');
                                                                    setUserSearchResults([]);
                                                                }}
                                                            >
                                                                <User size={16} /> 
                                                                <span>{u.nickname} ({u.username}) - #{u.id}</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                                {/* Always mounted, so screen readers announce each change */}
                                                <div role="status">
                                                    {isSearchingUsers ? (
                                                        <span className="sr-only">Searching</span>
                                                    ) : userSearchResults.length > 0 ? (
                                                        <span className="sr-only">{userSearchResults.length} {userSearchResults.length === 1 ? 'student' : 'students'} found</span>
                                                    ) : noMatch && (
                                                        <div className="search-results-dropdown aap-dropdown">
                                                            <div className="search-result-item">
                                                                {searchOutcome.failed ? 'Search failed' : 'No students found'}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            </>
                                        ) : (
                                            <div className="selected-user-pill aap-pill">
                                                <div className="user-info">
                                                    <User size={16} />
                                                    <span>{selectedUser.nickname} ({selectedUser.username}) - #{selectedUser.id}</span>
                                                </div>
                                                <button type="button" onClick={() => { moveFocusRef.current = true; setSelectedUser(null); }} aria-label="Clear selected student"><XCircle size={16} aria-hidden="true" /></button>
                                            </div>
                                        )}
                                    </div>

                                    <div className="form-group">
                                        <label htmlFor="input-193">Standard Project Template (Optional)</label>
                                        <select id="input-193"
                                            ref={templateSelectRef}
                                            className="form-control"
                                            value={assignForm.template_id ?? ''}
                                            onChange={(e) => {
                                                if (!e.target.value) {
                                                    setAssignForm({
                                                        name: '',
                                                        description: '',
                                                        link: '',
                                                        github_link: '',
                                                        video_url: '',
                                                        code_snippet: '',
                                                        image_url: '',
                                                        project_type: 'code',
                                                        template_id: null
                                                    });
                                                    return;
                                                }
                                                const sp = standardProjects.find(p => p.id === parseInt(e.target.value));
                                                if (sp) {
                                                    setAssignForm({
                                                        name: sp.name || '',
                                                        description: sp.description || '',
                                                        link: sp.link || '',
                                                        github_link: sp.github_link || '',
                                                        video_url: sp.video_url || '',
                                                        code_snippet: sp.code_snippet || '',
                                                        image_url: sp.image_url || '',
                                                        project_type: sp.project_type || 'code',
                                                        template_id: sp.id
                                                    });
                                                }
                                            }}
                                        >
                                            <option value="">-- Custom Project (Blank) --</option>
                                            {standardProjects.map(sp => (
                                                <option key={sp.id} value={sp.id}>{sp.name}</option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="form-group">
                                        <label htmlFor="input-project-type">Project type</label>
                                        <select id="input-project-type"
                                            name="project_type"
                                            className="form-control"
                                            value={assignForm.project_type}
                                            onChange={handleInputChange}
                                        >
                                            <option value="code">Code project</option>
                                            <option value="3d">3D model</option>
                                        </select>
                                    </div>

                                    <div className="form-group">
                                        <label htmlFor="input-220">Project Name *</label>
                                        <input id="input-220" 
                                            type="text" 
                                            name="name" 
                                            value={assignForm.name} 
                                            onChange={handleInputChange} 
                                            required 
                                            placeholder="e.g. My Awesome Game"
                                            className="form-control"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label htmlFor="input-232">Description</label>
                                        <textarea id="input-232" 
                                            name="description" 
                                            value={assignForm.description} 
                                            onChange={(e) => {
                                                handleInputChange(e);
                                                adjustTextareaHeight(e.target);
                                            }} 
                                            rows="4"
                                            placeholder="Tell the story of your project..."
                                            className="form-control"
                                        />
                                    </div>
                                </section>
                            )}

                            {activeTab === 'media' && (
                                <section className="form-section fade-in">
                                    <div className="form-group">
                                        <label htmlFor="input-251">Thumbnail Image URL</label>
                                        <input id="input-251" 
                                            type="text" 
                                            name="image_url" 
                                            value={assignForm.image_url} 
                                            onChange={handleInputChange} 
                                            placeholder="https://..."
                                            className="form-control"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label htmlFor="input-262">Demo Link</label>
                                        <input id="input-262" 
                                            type="url" 
                                            name="link" 
                                            value={assignForm.link} 
                                            onChange={handleInputChange} 
                                            placeholder="https://..."
                                            className="form-control"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label htmlFor="input-273">GitHub Link</label>
                                        <input id="input-273" 
                                            type="url" 
                                            name="github_link" 
                                            value={assignForm.github_link} 
                                            onChange={handleInputChange} 
                                            placeholder="https://github.com/..."
                                            className="form-control"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label htmlFor="input-284">Video URL</label>
                                        <input id="input-284" 
                                            type="url" 
                                            name="video_url" 
                                            value={assignForm.video_url} 
                                            onChange={handleInputChange} 
                                            placeholder="https://youtube.com/..."
                                            className="form-control"
                                        />
                                    </div>
                                </section>
                            )}

                            {activeTab === 'code' && (
                                <section className="form-section code-section fade-in h-full">
                                    <p className="hint">Paste the most interesting logic or function from your project here.</p>
                                    <textarea 
                                        name="code_snippet"
                                        aria-label="Code snippet"
                                        value={assignForm.code_snippet} 
                                        onChange={handleInputChange} 
                                        className="form-control code-editor h-full"
                                        placeholder={'def my_awesome_logic():\n    pass'}
                                    />
                                </section>
                            )}
                        </div>

                        <div className="form-footer sticky-footer">
                            <button type="button" onClick={() => navigate('/admin/to-review')} className="btn-cancel">
                                Cancel
                            </button>
                            <div className="action-group">
                                <button type="submit" disabled={isSubmitting} className="btn-save">
                                    <Save size={18} /> {isSubmitting ? 'Assigning...' : 'Assign Project'}
                                </button>
                            </div>
                        </div>
                    </form>
                </div>

                {/* A picture of the card: inert, so its mock link and button cannot be reached */}
                <div className="preview-pane" inert>
                    <div className="preview-content">
                        <div className="project-card mock-preview">
                            <div className="project-thumb">
                                <SmartImage 
                                    src={assignForm.image_url ? formatStaticUrl(assignForm.image_url) : null} 
                                    alt={assignForm.name || 'Preview'} 
                                    fallbackType="project"
                                />
                                {assignForm.video_url && (
                                    <div className="play-overlay"><Play size={24} fill="currentColor" /></div>
                                )}
                            </div>
                            <div className="project-content">
                                <h3>{assignForm.name || 'Project Name'}</h3>

                                <p className="preview-desc text-pre-wrap-break">
                                    {assignForm.description ? 
                                        (assignForm.description.length > 150 ? assignForm.description.substring(0, 150) + '...' : assignForm.description) 
                                        : 'A short description of your project will appear here...'}
                                </p>
                                
                                <div className="project-footer">
                                    {assignForm.link && (
                                        <button type="button" className="link-icon" onClick={(e) => e.preventDefault()} aria-label="Demo link (preview)"><ExternalLink size={16} aria-hidden="true" /></button>
                                    )}
                                    <button className="btn-text" onClick={(e) => e.preventDefault()}>Details</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default AdminAssignProject;
