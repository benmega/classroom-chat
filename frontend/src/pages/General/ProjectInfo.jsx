import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useParams, Link } from 'react-router-dom';
import { ArrowLeft, Award, BookOpen, Code2, CheckCircle2, HelpCircle, Loader2, Check, ExternalLink } from 'lucide-react';
import client from '../../api/client';
import { getErrorMessage } from '../../utils/apiError';
import useAuthStore from '../../store/useAuthStore';
import toast from 'react-hot-toast';
import { cssUrl } from '../../utils/formatters';
import './ProjectInfo.css';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useGoBack from '../../hooks/useGoBack';



// The student's project built from this template: by template_id, else by exact name (older projects).
const findAssigned = (projects, template) => (
    projects.find(p => p.template_id != null && String(p.template_id) === String(template.id))
    || projects.find(p => p.template_id == null && p.name === template.name)
);

const ProjectInfo = () => {
    useDocumentTitle('Project');
    const { projectId } = useParams();
    const { state } = useLocation();
    const { user } = useAuthStore();
    const goToMap = useGoBack(user?.role === 'student' && user?.slug ? `/course-progress/${user.slug}` : '/chat');
    // The server refuses new projects for these roles
    const canAssign = user?.role !== 'observer' && user?.role !== 'parent';
    
    const [project, setProject] = useState(state?.project || null);
    const [assignedProject, setAssignedProject] = useState(null);
    const [loading, setLoading] = useState(!project);
    const [assigning, setAssigning] = useState(false);
    const assignInFlightRef = useRef(false);
    const [error, setError] = useState(null);


    useEffect(() => {
        const loadDetails = async () => {
            setLoading(true);
            try {
                let currentProj = project;
                
                if (!currentProj) {
                    const res = await client.get('/api/project-templates');
                    const templates = res.data?.data?.templates || {};
                    const found = Object.values(templates).find(t => String(t.id) === String(projectId));
                    if (found) {
                        currentProj = found;
                        setProject(found);
                    } else {
                        setError('Project template not found.');
                        setLoading(false);
                        return;
                    }
                }
                
                if (user && currentProj) {
                    const profileRes = await client.get('/user/profile');
                    const userProfile = profileRes.data?.data?.target;
                    if (userProfile && userProfile.projects) {
                        const assigned = findAssigned(userProfile.projects, currentProj);
                        if (assigned) {
                            setAssignedProject(assigned);
                        }
                    }
                }
            } catch (err) {
                console.error('Error fetching project templates/profile:', err);
                setError('Failed to load project details.');
            } finally {
                setLoading(false);
            }
        };
        
        loadDetails();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId, user]);

    const handleAssign = async () => {
        if (!project || !user) return;
        if (assignInFlightRef.current) return;
        assignInFlightRef.current = true;
        setAssigning(true);
        
        const formData = new FormData();
        formData.append('name', project.name);
        formData.append('description', project.description || '');
        formData.append('student_id', user.id);
        formData.append('template_id', project.id);
        if (project.project_type) {
            formData.append('project_type', project.project_type);
        }
        
        try {
            const response = await client.post('/user/project/new', formData);
            if (response.data.status === 'success') {
                // The project exists now: keep it as assigned even if reloading the profile fails
                const createdId = response.data?.data?.project_id;
                let assigned = createdId != null ? { id: createdId } : null;
                try {
                    const profileRes = await client.get('/user/profile');
                    const userProfile = profileRes.data?.data?.target;
                    assigned = (userProfile?.projects && findAssigned(userProfile.projects, project)) || assigned;
                } catch (err) {
                    console.error('Profile reload after assignment failed:', err);
                }
                if (assigned) {
                    setAssignedProject(assigned);
                } else {
                    toast.error('Assigned, but the project could not be loaded. Reload the page.');
                }
            } else {
                toast.error(getErrorMessage({ response }, 'Failed to assign project.'));
            }
        } catch (err) {
            console.error('Assign project error:', err);
            toast.error(getErrorMessage(err, 'An error occurred during assignment.'));
        } finally {
            assignInFlightRef.current = false;
            setAssigning(false);
        }
    };

    if (loading) {
        return (
            <div className="project-info-page animate-page-entry">
                <div className="project-info-container project-loading-container">
                    <Loader2 size={40} className="animate-spin text-primary" />
                    <p>Loading project details...</p>
                </div>
            </div>
        );
    }

    if (error || !project) {
        return (
            <div className="project-info-page animate-page-entry">
                <div className="project-info-container project-not-found">
                    <h2>Oops!</h2>
                    <p>{error || 'Project template not found.'}</p>
                    <button className="btn-secondary mt-md" onClick={goToMap}>
                        <ArrowLeft size={16} /> Go Back
                    </button>
                </div>
            </div>
        );
    }

    const difficulty = project.difficulty || "Intermediate";
    const concepts = Array.isArray(project.concepts) ? project.concepts : [];
    const goals = Array.isArray(project.goals) ? project.goals : [];

    return (
        <div className="project-info-page animate-page-entry">
            <button className="btn-secondary mb-md" onClick={goToMap}>
                <ArrowLeft size={16} /> Back to Map
            </button>
            
            <div className="project-info-container">
                <div className="project-header-section">
                    <div className="project-header-main">
                        <div 
                            className="project-header-cover-img"
                            style={{ 
                                backgroundImage: cssUrl(project.image_url),
                                backgroundColor: project.image_url ? 'transparent' : 'var(--blue-600)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'white',
                                backgroundSize: 'cover',
                                backgroundPosition: 'center'
                            }}
                        >
                            {!project.image_url && <BookOpen size={64} />}
                        </div>
                        <h1 className="project-title">{project.name}</h1>
                    </div>
                </div>

                <div className="project-hero">
                    <div className="project-main-content">
                        <div className="project-description-section">
                            <h3 className="project-section-title">
                                <BookOpen size={20} /> Project Overview
                            </h3>
                            <div className="project-description-card">
                                <p>{project.description || "No description provided."}</p>
                            </div>
                        </div>

                        {goals.length > 0 && (
                            <div className="learning-goals-card">
                                <h3 className="project-section-title">
                                    <CheckCircle2 size={20} /> What You Will Learn
                                </h3>
                                <ul className="goals-list">
                                    {goals.map((goal, idx) => (
                                        <li key={idx} className="goal-item">
                                            <CheckCircle2 size={16} className="goal-check-icon" />
                                            <span>{goal}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </div>

                    <div className="project-sidebar-content">
                        {(assignedProject || canAssign) && (
                        <div className="action-card">
                            {assignedProject ? (
                                <div className="action-btn-wrapper">
                                    <Link to={`/project/edit/${assignedProject.id}`} className="btn-premium">
                                        Manage Project <ExternalLink size={16} />
                                    </Link>
                                </div>
                            ) : (
                                <div className="action-btn-wrapper">
                                    <button 
                                        className="btn-premium" 
                                        onClick={handleAssign}
                                        disabled={assigning}
                                    >
                                        {assigning ? (
                                            <>
                                                <Loader2 size={18} className="animate-spin" /> Assigning...
                                            </>
                                        ) : (
                                            'Assign to me'
                                        )}
                                    </button>
                                </div>
                            )}
                        </div>
                        )}

                        <div className="info-grid-card">
                            <div className="info-item">
                                <div className="info-icon-box">
                                    <Award size={20} />
                                </div>
                                <div className="info-text-box">
                                    <span className="info-label">Difficulty</span>
                                    <span className="info-value">{difficulty}</span>
                                </div>
                            </div>

                            {concepts.length > 0 && (
                                <div className="info-item">
                                    <div className="info-icon-box">
                                        <Code2 size={20} />
                                    </div>
                                    <div className="info-text-box">
                                        <span className="info-label">Concepts Covered</span>
                                        <span className="info-value">{concepts.join(', ')}</span>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ProjectInfo;
