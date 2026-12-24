import React, { useState, useRef, useEffect, useCallback, useId } from 'react';
import { Save, Trash2, Upload, Link as LinkIcon, Video, Code, Camera, Image as ImageIcon, ExternalLink, Play, ArrowRight, ArrowLeft, AlertCircle, Box, FileCode, FolderUp, Images, Files, HelpCircle } from 'lucide-react';
import AccessDenied from '../Error/AccessDenied';
import NotFound from '../Error/NotFound';
import useAuthStore from '../../store/useAuthStore';
import './ManageProject.css';
import SmartImage from '../../components/common/SmartImage';
import ScreenRecorder from '../../components/common/ScreenRecorder';
import Skeleton, { SkeletonGroup } from '../../components/common/Skeleton';
import EmptyState from '../../components/common/EmptyState';
import ModelViewer from '../../components/common/ModelViewer';
import ProjectFileList from './ProjectFileList';
import { formatStaticUrl } from '../../utils/formatters';
import { getFeedbackStyle } from '../../utils/projectFeedback';
import { acceptForKind, groupProjectFiles, primaryModelFile, projectFileUrl } from '../../utils/projectFiles';
import { modelFormatFromName } from '../../utils/modelFormats';

import { useProjectManagement } from '../../hooks/useProjectManagement';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMediaQuery from '../../hooks/useMediaQuery';

const STEP_NAMES = { core: 'Core Info', media: 'Media', code: 'Code & Files', review: 'Review' };

const InfoTooltip = ({ text }) => {
    const [open, setOpen] = useState(false);
    const bubbleId = useId();
    return (
        <span className={`info-tooltip-wrapper${open ? ' is-open' : ''}`}>
            <button
                type="button"
                className="info-tooltip-trigger"
                aria-label="More info"
                aria-expanded={open}
                aria-describedby={bubbleId}
                onClick={() => setOpen((value) => !value)}
                onBlur={() => setOpen(false)}
                onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); }}
            >
                <HelpCircle size={15} className="info-tooltip-icon" aria-hidden="true" />
            </button>
            <span id={bubbleId} className="info-tooltip-bubble" role="tooltip">{text}</span>
        </span>
    );
};

const countOf = (count, one, many) => `${count} ${count === 1 ? one : many}`;

// "1 model, 4 source files, 2 assets", naming only the kinds the project will hold
const describeFileCounts = ({ model, source, asset }) => [
    model > 0 && countOf(model, 'model', 'models'),
    source > 0 && countOf(source, 'source file', 'source files'),
    asset > 0 && countOf(asset, 'asset', 'assets'),
].filter(Boolean).join(', ');

const ManageProject = () => {
    useDocumentTitle('Manage project');
    const { user: currentUser } = useAuthStore();
    const {
        projectId,
        projectData,
        students,
        templates,
        selectedTemplate,
        isLoading,
        isSaving,
        imagePreview,
        projectVideo,
        clearProjectVideo,
        isCustomImage,
        error,
        retryLoad,
        projectType,
        existingFiles,
        pendingFiles,
        removedFileIds,
        fileCounts,
        pendingModelPreviewUrl,
        uploadProgress,
        videoStatus,
        handleInputChange,
        handleFileChange,
        handleRecordedVideo,
        addFiles,
        removePendingFile,
        toggleRemoveExisting,
        setCoverFromModelSnapshot,
        handleSubmit,
        handleDelete,
        handleCancel,
        adjustTextareaHeight
    } = useProjectManagement();

    const isPhone = useMediaQuery('(max-width: 800px)');
    const [isRecorderOpen, setIsRecorderOpen] = useState(false);
    const [activeTab, setActiveTab] = useState('core');
    const descRef = useRef(null);
    const viewerRef = useRef(null);
    const stepRef = useRef(null);
    const focusStepRef = useRef(false);

    const onRecordingComplete = (blob) => {
        handleRecordedVideo(blob);
        setIsRecorderOpen(false);
    };

    // Once the preview has drawn the model, a frame of it becomes the cover, unless the project has a cover
    // already (asking for the frame renders the scene again, so it is not even taken then)
    const handleModelLoad = useCallback(async () => {
        if (isCustomImage || !viewerRef.current) return;
        try {
            setCoverFromModelSnapshot(await viewerRef.current.snapshot());
        } catch (err) {
            // The cover simply stays as it is; the student can still upload one
            console.error('Failed to make a cover image from the model:', err);
        }
    }, [isCustomImage, setCoverFromModelSnapshot]);

    useEffect(() => {
        if (activeTab === 'core' && descRef.current) {
            adjustTextareaHeight(descRef.current);
        }
    }, [activeTab, projectData.description, adjustTextareaHeight]);

    // Next and Back can remove the button that was pressed (Next on the last step, Back on the first),
    // so focus goes to the step they opened
    useEffect(() => {
        if (!focusStepRef.current) return;
        focusStepRef.current = false;
        stepRef.current?.focus();
    }, [activeTab]);

    const handleNext = () => {
        focusStepRef.current = true;
        if (activeTab === 'core') setActiveTab('media');
        else if (activeTab === 'media') setActiveTab('code');
        else if (activeTab === 'code' && currentUser?.role === 'admin') setActiveTab('review');
    };

    const handleBack = () => {
        focusStepRef.current = true;
        if (activeTab === 'review') setActiveTab('code');
        else if (activeTab === 'code') setActiveTab('media');
        else if (activeTab === 'media') setActiveTab('core');
    };

    if (isLoading) return (
        <SkeletonGroup label="Loading project..." className="manage-project-page" style={{ padding: '0' }}>
            <div className="manage-project-grid">
                <div className="form-column">
                    <div className="form-wizard-header">
                        <Skeleton height="40px" width="30%" borderRadius="8px" />
                        <Skeleton height="40px" width="30%" borderRadius="8px" />
                        <Skeleton height="40px" width="30%" borderRadius="8px" />
                    </div>
                    <div className="form-wizard-content" style={{ marginTop: '1.5rem' }}>
                        <div className="form-section">
                            <Skeleton height="32px" width="40%" style={{ marginBottom: '1.5rem' }} />
                            <div className="form-group" style={{ marginBottom: '1.5rem' }}>
                                <Skeleton height="20px" width="100px" style={{ marginBottom: '0.5rem' }} />
                                <Skeleton height="45px" borderRadius="8px" />
                            </div>
                            <div className="form-group" style={{ marginBottom: '1.5rem' }}>
                                <Skeleton height="20px" width="100px" style={{ marginBottom: '0.5rem' }} />
                                <Skeleton height="120px" borderRadius="8px" />
                            </div>
                            <div className="form-group" style={{ marginBottom: '1.5rem' }}>
                                <Skeleton height="20px" width="120px" style={{ marginBottom: '0.5rem' }} />
                                <Skeleton height="45px" borderRadius="8px" />
                            </div>
                        </div>
                    </div>
                </div>
                <div className="preview-column">
                    <div className="project-presentation-card card" style={{ padding: '0', overflow: 'hidden', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
                        <Skeleton height="220px" borderRadius="12px 12px 0 0" />
                        <div style={{ padding: '1.5rem' }}>
                            <Skeleton height="32px" width="60%" style={{ marginBottom: '1rem' }} />
                            <Skeleton height="18px" width="90%" style={{ marginBottom: '0.5rem' }} />
                            <Skeleton height="18px" width="80%" style={{ marginBottom: '0.5rem' }} />
                            <Skeleton height="18px" width="40%" style={{ marginBottom: '1.5rem' }} />
                        </div>
                    </div>
                </div>
            </div>
        </SkeletonGroup>
    );

    if (error === 'forbidden') return <AccessDenied as="div" />;
    if (error === 'not_found') return <NotFound message="The project you are looking for does not exist or you do not have permission to view it." />;

    if (error === 'load_failed') return (
        <EmptyState
            icon={AlertCircle}
            title="Failed to load project"
            titleAs="h1"
            action={<button type="button" className="btn-primary" onClick={retryLoad}>Try again</button>}
        />
    );

    const feedback = getFeedbackStyle(projectData.status);
    const is3d = projectType === '3d';
    const savedFiles = groupProjectFiles(existingFiles);
    const showModelFirst = is3d || savedFiles.models.length > 0;
    const savedModel = primaryModelFile(existingFiles.filter((file) => !removedFileIds.has(file.id)));
    const pendingModel = pendingFiles.model[0];
    // The model the preview shows: a newly picked one first, else the saved one the project keeps
    let previewModel = null;
    if (pendingModel && pendingModelPreviewUrl) {
        previewModel = { src: pendingModelPreviewUrl, name: pendingModel.file.name };
    } else if (savedModel) {
        previewModel = {
            src: projectFileUrl(savedModel),
            name: savedModel.name,
            downloadUrl: projectFileUrl(savedModel, { download: true }),
        };
    }
    const fileSummary = describeFileCounts(fileCounts);
    const isLastStep = currentUser?.role === 'admin' ? activeTab === 'review' : activeTab === 'code';

    const pickFiles = (kind) => (e) => {
        addFiles(kind, e.target.files);
        // Cleared so that picking the same file again, say after removing it from the list, still fires a change
        e.target.value = '';
    };

    const renderFileList = (kind, saved, label, emptyText) => (
        <ProjectFileList
            label={label}
            existingFiles={saved}
            pendingFiles={pendingFiles[kind]}
            removedFileIds={removedFileIds}
            onRemovePending={(localId) => removePendingFile(kind, localId)}
            onToggleRemoveExisting={toggleRemoveExisting}
            emptyText={emptyText}
        />
    );

    const modelCard = (
        <div className={`media-input-card${!is3d && savedFiles.models.length === 0 && pendingFiles.model.length === 0 ? ' compact-model-card' : ''}`}>
            <div className="media-card-header">
                <h4><Box size={16} /> 3D Model</h4>
                <InfoTooltip text="Export from Tinkercad with Export > .STL, or from Blender with File > Export > STL or glTF. We will make a cover image from it if you have none." />
            </div>
            <label className="file-upload-btn primary-upload">
                <Upload size={16} /> Upload 3D Model
                <input type="file" name="model_files" multiple accept={acceptForKind('model')} onChange={pickFiles('model')} className="sr-only" />
            </label>
            {renderFileList('model', savedFiles.models, '3D model files', 'No 3D model yet.')}
        </div>
    );

    return (
        <div className="manage-project-page">
            <form onSubmit={handleSubmit} className="manage-project-form">
                <div className="manage-project-grid">
                    <div className="form-column">
                        <h1 className="sr-only">{projectId ? 'Edit project' : 'New project'}</h1>
                        {projectData.status === 'rejected' && (
                            <div className="revision-notice-banner">
                                <div className="revision-notice-title">
                                    <AlertCircle size={18} /> Revision Requested
                                </div>
                                {projectData.teacher_comment && (
                                    <p className="revision-notice-feedback">"{projectData.teacher_comment}"</p>
                                )}
                                <p className="revision-notice-subtext">Please make your updates below and save to resubmit your project for review.</p>
                            </div>
                        )}

                        <div className="form-wizard-header">
                            <button type="button" className={`step ${activeTab === 'core' ? 'active' : ''}`} aria-current={activeTab === 'core' ? 'step' : undefined} onClick={() => setActiveTab('core')}>1. Core Info</button>
                            <button type="button" className={`step ${activeTab === 'media' ? 'active' : ''}`} aria-current={activeTab === 'media' ? 'step' : undefined} onClick={() => setActiveTab('media')}>2. Media</button>
                            <button type="button" className={`step ${activeTab === 'code' ? 'active' : ''}`} aria-current={activeTab === 'code' ? 'step' : undefined} onClick={() => setActiveTab('code')}>3. Code &amp; Files</button>
                            {currentUser?.role === 'admin' && (
                                <button type="button" className={`step ${activeTab === 'review' ? 'active' : ''}`} aria-current={activeTab === 'review' ? 'step' : undefined} onClick={() => setActiveTab('review')}>4. Review</button>
                            )}
                        </div>



                        <div className="form-wizard-content" ref={stepRef} tabIndex={-1} role="group" aria-label={STEP_NAMES[activeTab]}>
                            {activeTab === 'core' && (
                                <div className="form-section fade-in">
                                    <div className="form-group">
                                        <div className="form-label-row">
                                            <label htmlFor="input-155">Project Name</label>
                                            <InfoTooltip text="Choose a default project name from the suggestions to use its template, or type any other name for a custom project." />
                                            {selectedTemplate !== 'custom' && (
                                                <span className="optional-badge">Template</span>
                                            )}
                                        </div>
                                        <input id="input-155"
                                            type="text"
                                            name="name"
                                            list="project-template-options"
                                            value={projectData.name || ''}
                                            onChange={handleInputChange}
                                            placeholder={isPhone ? "Choose a template" : "Choose a template or type a custom name..."}
                                            className="form-control title-input-left"
                                            required
                                        />
                                        <datalist id="project-template-options">
                                            {Object.keys(templates).map(t => (
                                                <option key={t} value={t} />
                                            ))}
                                        </datalist>
                                    </div>
                                    <div className="form-group">
                                        <label htmlFor="input-168">Description</label>
                                        <textarea id="input-168"
                                            ref={descRef}
                                            name="description"
                                            value={projectData.description || ''}
                                            onChange={(e) => { handleInputChange(e); adjustTextareaHeight(e.target); }}
                                            placeholder="What is this project about? What did you learn?"
                                            className="form-control desc-input-left"
                                            rows="4"
                                        />
                                    </div>
                                    <div className="form-row-2col">
                                        <div className="form-group">
                                            <label htmlFor="input-180">Demo Link <span className="optional-badge">Optional</span></label>
                                            <div className="video-input-wrapper">
                                                <LinkIcon size={16} className="input-icon-inside" />
                                                <input id="input-180"
                                                    type="url"
                                                    name="link"
                                                    value={projectData.link || ''}
                                                    onChange={handleInputChange}
                                                    placeholder="https://..."
                                                    className="form-control with-icon-pl"
                                                />
                                            </div>
                                        </div>
                                        <div className="form-group">
                                            <label htmlFor="input-github-link">GitHub Link <span className="optional-badge">Optional</span></label>
                                            <div className="video-input-wrapper">
                                                <LinkIcon size={16} className="input-icon-inside" />
                                                <input id="input-github-link"
                                                    type="url"
                                                    name="github_link"
                                                    value={projectData.github_link || ''}
                                                    onChange={handleInputChange}
                                                    placeholder="https://github.com/..."
                                                    className="form-control with-icon-pl"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {activeTab === 'media' && (
                                <div className="form-section fade-in">
                                    {showModelFirst && modelCard}

                                    <div className="media-input-card">
                                        <div className="media-card-header">
                                            <h4><ImageIcon size={16} /> Cover Image</h4>
                                            <InfoTooltip text="Upload a thumbnail to represent your project." />
                                        </div>
                                        <label className="file-upload-btn primary-upload">
                                            <Upload size={16} /> {imagePreview || projectData.image_url ? 'Change Cover Image' : 'Upload Image'}
                                            <input type="file" name="project_image" onChange={handleFileChange} accept="image/*" className="sr-only" />
                                        </label>
                                    </div>

                                    <div className="media-input-card">
                                        <div className="media-card-header">
                                            <h4><Video size={16} /> Video Presentation</h4>
                                            <InfoTooltip text="Add a YouTube/Vimeo link, or upload/record a video directly." />
                                        </div>
                                        
                                        <div className="video-input-wrapper">
                                            <Video size={16} className="input-icon-inside" />
                                            <input 
                                                type="text" 
                                                name="video_url" 
                                                value={projectData.video_url || ''} 
                                                onChange={handleInputChange} 
                                                placeholder="YouTube/Vimeo URL" 
                                                aria-label="Video URL (YouTube or Vimeo)"
                                                className="form-control with-icon-pl" 
                                            />
                                        </div>
                                        <div className="or-divider"><span>OR</span></div>
                                        <div className="video-upload-actions">
                                            <label className="file-upload-btn secondary-upload">
                                                <Upload size={16} /> Upload Video
                                                <input type="file" name="project_video" onChange={handleFileChange} accept="video/*" className="sr-only" />
                                            </label>
                                            <button type="button" className="file-upload-btn action-record" onClick={() => setIsRecorderOpen(true)}>
                                                <Camera size={16} /> Record Screen
                                            </button>
                                        </div>
                                        {projectVideo && (
                                            <div className="file-selected-row">
                                                <span className="file-name success-text">Selected: {projectVideo.name.split(/[\\/]/).pop()}</span>
                                                {typeof clearProjectVideo === 'function' && (
                                                    <button type="button" className="project-file-action" onClick={clearProjectVideo} aria-label="Remove selected video">
                                                        {/* The icon is all that shows on phones */}
                                                        <Trash2 size={14} aria-hidden="true" /> Remove
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                        {!projectVideo && videoStatus === 'failed' && (
                                            <p className="media-hint" role="alert">Video upload failed. Upload it again.</p>
                                        )}
                                        {projectData.video_url && projectVideo && (
                                            <p className="media-hint video-replace-hint">Uploaded video will replace the video URL when saved.</p>
                                        )}
                                    </div>

                                    {!showModelFirst && modelCard}
                                </div>
                            )}

                            {activeTab === 'code' && (
                                <div className="form-section fade-in">
                                    {is3d && <p className="media-hint">Everything in this step is optional for a 3D model.</p>}
                                    <div className="form-group">
                                        <div className="form-label-row">
                                            <label htmlFor="project-code-snippet">Highlighted Code Snippet <span className="optional-badge">Optional</span></label>
                                            <InfoTooltip text="Paste the most interesting part of your code. It is shown highlighted on your project." />
                                        </div>
                                        <textarea id="project-code-snippet"
                                            name="code_snippet"
                                            value={projectData.code_snippet || ''}
                                            onChange={handleInputChange}
                                            className="form-control inline-code-editor"
                                            placeholder="def my_awesome_function():\n    pass"
                                            rows={5}
                                        />
                                    </div>

                                    <div className="media-input-card">
                                        <div className="media-card-header">
                                            <h4><FileCode size={16} /> Source Files</h4>
                                            <InfoTooltip text="Add your code files, or a whole project folder to keep its folders. Hidden files and folders, node_modules, venv and __pycache__ are left out." />
                                        </div>
                                        <div className="upload-actions-row">
                                            <label className="file-upload-btn secondary-upload">
                                                <Upload size={16} /> Add Files
                                                <input type="file" name="source_files" multiple accept={acceptForKind('source')} onChange={pickFiles('source')} className="sr-only" />
                                            </label>
                                            <label className="file-upload-btn secondary-upload">
                                                <FolderUp size={16} /> Add a Folder
                                                <input type="file" name="source_folder" multiple webkitdirectory="" onChange={pickFiles('source')} className="sr-only" />
                                            </label>
                                        </div>
                                        {renderFileList('source', savedFiles.sources, 'Source files', 'No source files yet.')}
                                    </div>

                                    <div className="media-input-card">
                                        <div className="media-card-header">
                                            <h4><Images size={16} /> Assets</h4>
                                            <InfoTooltip text="Images, sounds and PDFs that belong to your project." />
                                        </div>
                                        <label className="file-upload-btn secondary-upload">
                                            <Upload size={16} /> Add Assets
                                            <input type="file" name="asset_files" multiple accept={acceptForKind('asset')} onChange={pickFiles('asset')} className="sr-only" />
                                        </label>
                                        {renderFileList('asset', savedFiles.assets, 'Asset files', 'No assets yet.')}
                                    </div>
                                </div>
                            )}
                            
                            {activeTab === 'review' && currentUser?.role === 'admin' && (
                                <div className="form-section fade-in">
                                    <div className="admin-controls-panel">
                                        <h4>Admin Controls</h4>
                                        <div className="form-group">
                                            <label htmlFor="input-123">Assign to Student</label>
                                            <select id="input-123" name="student_id" value={projectData.student_id || ''} onChange={handleInputChange} className="form-control" required>
                                                <option value="">Select Student</option>
                                                {students.map(s => <option key={s.id} value={s.id}>{s.username}</option>)}
                                            </select>
                                        </div>
                                        <div className="form-group">
                                            <label htmlFor="input-130">Teacher Comment</label>
                                            <textarea id="input-130" name="teacher_comment" value={projectData.teacher_comment || ''} onChange={(e) => { handleInputChange(e); adjustTextareaHeight(e.target); }} rows="2" className="form-control admin-textarea" />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                    </div>

                    <div className="preview-column" role="region" aria-label="Project preview">
                        <div className="preview-sticky-container">
                            <div className={`preview-card-wrapper highlight-${activeTab}`}>
                                <div className="project-presentation-card">
                                    
                                    <div className="preview-section-media">
                                        <div className="hero-background">
                                            {previewModel ? (
                                                <ModelViewer
                                                    key={previewModel.src}
                                                    ref={viewerRef}
                                                    src={previewModel.src}
                                                    filename={previewModel.name}
                                                    format={modelFormatFromName(previewModel.name) || undefined}
                                                    downloadUrl={previewModel.downloadUrl}
                                                    ariaLabel={`3D preview of ${previewModel.name}`}
                                                    onLoad={handleModelLoad}
                                                    className="preview-model-viewer"
                                                    compact
                                                />
                                            ) : (
                                                <>
                                                    <SmartImage src={imagePreview || formatStaticUrl(projectData.image_url) || null} alt={projectData.name || 'Cover'} fallbackType="project" />
                                                    {(projectData.video_url || projectVideo) && <div className="play-overlay"><Play size={48} fill="currentColor" /></div>}
                                                </>
                                            )}
                                        </div>
                                    </div>

                                    <div className="preview-section-core">
                                        {/* Not a heading: it is a mock-up that changes with every keystroke */}
                                        <p className={`preview-title ${projectData.name ? '' : 'placeholder-text'}`}>
                                            {projectData.name || 'Project Name...'}
                                        </p>
                                        
                                        {projectData.link && (
                                            <div className="link-preview">
                                                <ExternalLink size={14} /> {projectData.link}
                                            </div>
                                        )}

                                        <p className={`preview-desc ${projectData.description ? '' : 'placeholder-text'}`}>
                                            {projectData.description || 'Tell the story of your project...'}
                                        </p>

                                        {fileSummary && (
                                            <p className="preview-file-summary"><Files size={14} /> {fileSummary}</p>
                                        )}
                                        
                                        {projectData.teacher_comment && (
                                            <div className={`card-teacher-feedback mt-3 ${feedback.className}`}>
                                                <feedback.Icon size={14} /> {feedback.noteLabel}: {projectData.teacher_comment}
                                            </div>
                                        )}
                                    </div>

                                    <div className="preview-section-code">
                                        {projectData.code_snippet ? (
                                            <div className="inline-code-section">
                                                <h4><Code size={16} /> Code Snippet</h4>
                                                <pre className="code-preview-block"><code>{projectData.code_snippet}</code></pre>
                                            </div>
                                        ) : is3d ? (
                                            !previewModel && (
                                                <div className="inline-code-section placeholder-code">
                                                    <h4><Box size={16} /> 3D Model</h4>
                                                    <div className="no-code-preview">No 3D model yet. Upload it in the Media step and it will appear at the top, ready to spin and zoom.</div>
                                                </div>
                                            )
                                        ) : (
                                            <div className="inline-code-section placeholder-code">
                                                <h4><Code size={16} /> Code Snippet</h4>
                                                <div className="no-code-preview">Source code preview not available.</div>
                                            </div>
                                        )}
                                    </div>

                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="floating-action-bar">
                    <div className="footer-left">
                        <button type="button" onClick={handleCancel} className="btn-cancel">
                            Cancel
                        </button>
                        {projectId && (
                            <button type="button" onClick={handleDelete} className="btn-delete">
                                <Trash2 size={18} /> Delete Project
                            </button>
                        )}
                    </div>
                    
                    <div className="footer-actions">
                        {activeTab !== 'core' && (
                            <button type="button" className="btn-secondary-outline" onClick={handleBack}>
                                <ArrowLeft size={16} /> Back
                            </button>
                        )}
                        {/* Distinct keys: without them React keeps one DOM node for both buttons, so a click on Next
                            turns that node into the submit button before the browser applies the click's default
                            action, and the form is submitted a step early. */}
                        {!isLastStep && (
                            <button key="next" type="button" className="btn-primary" onClick={handleNext}>
                                Next <ArrowRight size={16} />
                            </button>
                        )}
                        {(isLastStep || projectId) && (
                            <button key="save" type="submit" disabled={isSaving} className="btn-save">
                                <Save size={18} /> {isSaving ? (uploadProgress === null ? 'Saving...' : `Uploading ${uploadProgress}%`) : (projectData.status === 'rejected' ? 'Resubmit for Review' : (projectId ? 'Update Project' : 'Create Project'))}
                            </button>
                        )}
                    </div>
                    {/* Announced in quarter steps: every percent would flood a screen reader */}
                    <span className="sr-only" role="status" aria-live="polite">
                        {uploadProgress === null ? '' : `Uploading your files: ${Math.floor(uploadProgress / 25) * 25} percent done.`}
                    </span>
                </div>
            </form>

            <ScreenRecorder
                isOpen={isRecorderOpen}
                onClose={() => setIsRecorderOpen(false)}
                onRecordingComplete={onRecordingComplete}
            />
        </div>
    );
};

export default ManageProject;
