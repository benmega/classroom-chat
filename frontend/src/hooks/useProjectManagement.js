import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import client from '../api/client';
import { getErrorMessage } from '../utils/apiError';
import { showConfirm } from '../utils/confirm';
import toast from 'react-hot-toast';
import useAuthStore from '../store/useAuthStore';
import { formatStaticUrl } from '../utils/formatters';
import { extractVideoThumbnail } from '../utils/video';
import { validateNewFiles, normalizeProjectPath } from '../utils/projectFiles';

const NO_COVER_MESSAGE = 'Could not make a cover from this video. Upload an image instead.';

const PROJECT_TYPES = ['code', '3d'];
// The type a project or template states, or null when it states none we know (an older server sends none)
const knownProjectType = (value) => (PROJECT_TYPES.includes(value) ? value : null);

// The form field each kind of file is uploaded under
const FILE_FIELDS = { model: 'model_files', source: 'source_files', asset: 'asset_files' };
const FILE_KIND_LIST = Object.keys(FILE_FIELDS);
const NO_PENDING_FILES = { model: [], source: [], asset: [] };

// A picked folder can hold hundreds of files the project cannot take. Past this many, the remaining
// rejections are counted in one toast instead of burying the page.
const MAX_REJECTION_TOASTS = 3;

// Folders nobody means to publish with a project: installed dependencies and caches (hidden folders such
// as .git are skipped as well). Left in, they would use up the file cap before the student's own files.
const SKIPPED_FOLDERS = new Set(['node_modules', '__pycache__', 'venv']);

// Where a file sits inside the project: its place in a picked folder, top folder included, else its name,
// cleaned the way the server stores it so it matches the saved paths
const relativePathOf = (file, kind) => {
    const raw = file.webkitRelativePath || file.name;
    return normalizeProjectPath(kind, raw) || raw;
};

const isSkippedInFolder = (file) => {
    if (!file.webkitRelativePath) return false;
    const folders = file.webkitRelativePath.split('/');
    const name = folders.pop();
    // The first folder is the one the student picked, so its own name never counts against it
    return name.startsWith('.') || folders.slice(1).some((folder) => folder.startsWith('.') || SKIPPED_FOLDERS.has(folder));
};

// A template's value for a text field replaces the current one only when the student has typed nothing
// there, or still has the previous template's own value
const fillUnlessTyped = (current, fromTemplate, fromPrevTemplate) => (
    fromTemplate != null && (!current || current === fromPrevTemplate) ? fromTemplate : current
);

const SNAPSHOT_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export const useProjectManagement = () => {
    const { projectId } = useParams();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const studentIdParam = searchParams.get('student_id');
    const { user: currentUser } = useAuthStore();
    const isAdmin = currentUser?.role === 'admin';
    
    const [projectData, setProjectData] = useState({
        name: '',
        description: '',
        link: '',
        github_link: '',
        video_url: '',
        code_snippet: '',
        teacher_comment: '',
        status: 'pending',
        student_id: studentIdParam || ''
    });
    
    const [students, setStudents] = useState([]);
    const [templates, setTemplates] = useState({});
    const [selectedTemplate, setSelectedTemplate] = useState('custom');
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [projectImage, setProjectImage] = useState(null);
    const [imagePreview, setImagePreview] = useState(null);
    const [projectVideo, setProjectVideo] = useState(null);
    const [isCustomImage, setIsCustomImage] = useState(false);
    const [error, setError] = useState(null);
    const [loadAttempt, setLoadAttempt] = useState(0);
    const [projectType, setProjectTypeState] = useState('code');
    const [existingFiles, setExistingFiles] = useState([]);
    const [pendingFiles, setPendingFiles] = useState(NO_PENDING_FILES);
    const [removedFileIds, setRemovedFileIds] = useState(() => new Set());
    const [pendingModelPreviewUrl, setPendingModelPreviewUrl] = useState(null);
    // Percent of the request body sent while a save carries files, else null
    const [uploadProgress, setUploadProgress] = useState(null);
    const [videoStatus, setVideoStatus] = useState(null);
    // The object URL behind the current image preview, if it was made from a local file
    // (a preview of the saved server image is a plain URL and needs no cleanup).
    const previewBlobRef = useRef(null);
    const isMountedRef = useRef(true);
    // The pending files as last set, for a second pick that arrives before React has re-rendered
    const pendingFilesRef = useRef(NO_PENDING_FILES);
    // The first pending model and the object URL that previews it
    const modelPreviewRef = useRef({ file: null, url: null });
    // isCustomImage for a model snapshot that resolves after the student picked a cover of their own
    const customCoverRef = useRef(false);
    // The cover made from the picked video, and the preview it replaced, so Remove can undo it
    const videoCoverRef = useRef(null);
    const nextLocalFileIdRef = useRef(1);
    const submitInFlightRef = useRef(false);
    const initialTemplateIdRef = useRef(null);
    // The video link as loaded, so a save only sends one the student changed
    const loadedVideoUrlRef = useRef(null);
    const templateChangedRef = useRef(false);
    // Set by any edit the student makes, so Cancel can ask before dropping it
    const isDirtyRef = useRef(false);

    const revokePreviewBlob = useCallback(() => {
        if (previewBlobRef.current) {
            URL.revokeObjectURL(previewBlobRef.current);
            previewBlobRef.current = null;
        }
    }, []);

    const revokeModelPreview = useCallback(() => {
        if (modelPreviewRef.current.url) {
            URL.revokeObjectURL(modelPreviewRef.current.url);
        }
        modelPreviewRef.current = { file: null, url: null };
    }, []);

    // Previews a local file, releasing the blob URL of the one it replaces.
    // A video thumbnail can finish extracting after the page is gone: that late
    // preview must not create a blob URL nothing would ever release.
    const setPreviewFromFile = useCallback((file) => {
        if (!isMountedRef.current) return;
        revokePreviewBlob();
        previewBlobRef.current = URL.createObjectURL(file);
        setImagePreview(previewBlobRef.current);
    }, [revokePreviewBlob]);

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            revokePreviewBlob();
            revokeModelPreview();
        };
    }, [revokePreviewBlob, revokeModelPreview]);

    useEffect(() => {
        if (!projectId && studentIdParam) {
            setProjectData(prev => ({ ...prev, student_id: studentIdParam }));
        }
    }, [projectId, studentIdParam]);

    useEffect(() => {
        const fetchData = async () => {
            setIsLoading(true);
            setError(null);
            try {
                const [studentRes, projectRes, templatesRes] = await Promise.all([
                    isAdmin ? client.get('/user/project/new') : Promise.resolve(null),
                    projectId ? client.get(`/user/project/edit/${projectId}`) : Promise.resolve(null),
                    // Templates only fill in defaults: without them the project still loads
                    client.get('/api/project-templates').catch((err) => {
                        console.error('Error fetching project templates:', err);
                        toast.error('Failed to load project templates.');
                        return null;
                    })
                ]);

                const fetchedTemplates = templatesRes?.data?.data?.templates || {};
                setTemplates(fetchedTemplates);

                if (studentRes) {
                    setStudents(studentRes.data.data.students || []);
                }

                if (projectRes && projectRes.data.status === 'success') {
                    const p = projectRes.data.data.project;
                    loadedVideoUrlRef.current = p.video_url || '';
                    setProjectData({
                        name: p.name || '',
                        description: p.description || '',
                        link: p.link || '',
                        github_link: p.github_link || '',
                        video_url: p.video_url || '',
                        code_snippet: p.code_snippet || '',
                        teacher_comment: p.teacher_comment || '',
                        status: p.status || 'pending',
                        student_id: p.user_id || ''
                    });
                    if (p.image_url) {
                        revokePreviewBlob();
                        setImagePreview(formatStaticUrl(p.image_url));
                        setIsCustomImage(true);
                        customCoverRef.current = true;
                    }
                    setVideoStatus(p.video_status || null);
                    setExistingFiles(Array.isArray(p.files) ? p.files : []);
                    
                    initialTemplateIdRef.current = p.template_id ?? null;
                    templateChangedRef.current = false;
                    // when present, else by exact (case-insensitive) name for older projects.
                    let matchingTemplate = 'custom';
                    const templateNames = Object.keys(fetchedTemplates);
                    if (p.template_id != null) {
                        const byId = templateNames.find(t => String(fetchedTemplates[t]?.id) === String(p.template_id));
                        if (byId) matchingTemplate = byId;
                    } else if (p.name) {
                        const byName = templateNames.find(t => t.toLowerCase() === p.name.toLowerCase());
                        if (byName) matchingTemplate = byName;
                    }
                    setSelectedTemplate(matchingTemplate);
                    setProjectTypeState(
                        knownProjectType(p.project_type)
                        || knownProjectType(fetchedTemplates[matchingTemplate]?.project_type)
                        || 'code'
                    );
                }
            } catch (error) {
                console.error('Error fetching project data:', error);
                if (error.response?.status === 403) {
                    setError('forbidden');
                } else if (error.response?.status === 404) {
                    setError('not_found');
                } else {
                    setError('load_failed');
                }
            } finally {
                setIsLoading(false);
            }
        };

        fetchData();
    }, [projectId, isAdmin, revokePreviewBlob, loadAttempt]);

    const retryLoad = useCallback(() => setLoadAttempt(n => n + 1), []);

    const adjustTextareaHeight = (target) => {
        if (!target) return;
        target.style.height = 'auto';
        target.style.height = `${target.scrollHeight}px`;
    };

    const handleInputChange = (e) => {
        isDirtyRef.current = true;
        const { name, value } = e.target;
        if (name === 'name') {
            templateChangedRef.current = true;
            const trimmed = (value || '').trim().toLowerCase();
            const matched = trimmed
                ? (Object.keys(templates).find(t => t.toLowerCase() === trimmed) || 'custom')
                : 'custom';
            const prevTemplate = selectedTemplate;
            setSelectedTemplate(matched);
            if (matched !== 'custom') {
                const tmpl = templates[matched] || {};
                const prevTmpl = prevTemplate !== 'custom' ? templates[prevTemplate] : null;
                setProjectData(prev => ({
                    ...prev,
                    name: value,
                    description: (!prev.description || prev.description === prevTmpl?.description)
                        ? (tmpl.description || '')
                        : prev.description,
                    link: fillUnlessTyped(prev.link, tmpl.link, prevTmpl?.link),
                    github_link: fillUnlessTyped(prev.github_link, tmpl.github_link, prevTmpl?.github_link),
                    code_snippet: fillUnlessTyped(prev.code_snippet, tmpl.code_snippet, prevTmpl?.code_snippet),
                }));
                // A cover that will be uploaded (a video thumbnail) keeps its preview
                if (!isCustomImage && !projectImage && tmpl.image_url) {
                    revokePreviewBlob();
                    setImagePreview(formatStaticUrl(tmpl.image_url));
                }
                setProjectTypeState(knownProjectType(tmpl.project_type) || 'code');
            } else {
                setProjectData(prev => ({ ...prev, name: value }));
                if (prevTemplate !== 'custom') {
                    setProjectTypeState('code');
                }
            }
            return;
        }
        setProjectData(prev => ({ ...prev, [name]: value }));
        
        if (e.target.tagName && e.target.tagName.toLowerCase() === 'textarea') {
            adjustTextareaHeight(e.target);
        }
    };

    const handleTemplateChange = (e) => {
        isDirtyRef.current = true;
        const template = e.target.value;
        templateChangedRef.current = true;
        setSelectedTemplate(template);
        if (template !== 'custom') {
            const tmpl = templates[template] || {};
            setProjectData(prev => ({ 
                ...prev, 
                name: template,
                description: tmpl.description || '',
                link: tmpl.link ?? prev.link,
                github_link: tmpl.github_link ?? prev.github_link,
                code_snippet: tmpl.code_snippet ?? prev.code_snippet,
            }));
            if (!isCustomImage && !projectImage && tmpl.image_url) {
                revokePreviewBlob();
                setImagePreview(formatStaticUrl(tmpl.image_url));
            }
            // A template decides what kind of project it is
            setProjectTypeState(knownProjectType(tmpl.project_type) || 'code');
        } else {
            setProjectData(prev => ({
                ...prev,
                name: (!projectId || prev.name === selectedTemplate) ? '' : prev.name
            }));
        }
    };

    const setProjectType = (value) => {
        const type = knownProjectType(value);
        if (type) setProjectTypeState(type);
    };

    // Only the first video cover remembers what it replaced; a later one replaces a cover made by the last
    const keepPreviousPreview = (previous) => {
        if (!videoCoverRef.current) {
            videoCoverRef.current = { previous: previous === previewBlobRef.current ? null : previous };
        }
    };

    const handleFileChange = async (e) => {
        const { name, files } = e.target;
        if (files && files[0]) {
            isDirtyRef.current = true;
            if (name === 'project_image') {
                setProjectImage(files[0]);
                setPreviewFromFile(files[0]);
                setIsCustomImage(true);
                customCoverRef.current = true;
                videoCoverRef.current = null;
            } else if (name === 'project_video') {
                setProjectVideo(files[0]);
                
                if (!isCustomImage) {
                    try {
                        const previousPreview = imagePreview;
                        const thumbnailBlob = await extractVideoThumbnail(files[0]);
                        const thumbnailFile = new File([thumbnailBlob], "video_thumbnail.jpg", { type: "image/jpeg" });
                        if (customCoverRef.current) return;
                        setProjectImage(thumbnailFile);
                        keepPreviousPreview(previousPreview);
                        setPreviewFromFile(thumbnailFile);
                        toast.success('Generated thumbnail from video!');
                    } catch (err) {
                        console.error('Failed to extract thumbnail:', err);
                        toast.error(NO_COVER_MESSAGE);
                    }
                }
            }
        }
    };

    const handleRecordedVideo = async (blob) => {
        isDirtyRef.current = true;
        if (!blob) return;
        const file = new File([blob], `recorded_video_${Date.now()}.webm`, { type: 'video/webm' });
        setProjectVideo(file);

        const downloadUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = file.name;
        link.setAttribute('download', file.name);
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(downloadUrl);
        
        if (!isCustomImage) {
            try {
                const previousPreview = imagePreview;
                const thumbnailBlob = await extractVideoThumbnail(file);
                const thumbnailFile = new File([thumbnailBlob], "video_thumbnail.jpg", { type: "image/jpeg" });
                if (customCoverRef.current) return;
                setProjectImage(thumbnailFile);
                keepPreviousPreview(previousPreview);
                setPreviewFromFile(thumbnailFile);
                toast.success('Generated thumbnail from recording!');
            } catch (err) {
                console.error('Failed to extract thumbnail:', err);
                toast.error(NO_COVER_MESSAGE);
            }
        }
    };

    // The viewer previews one model: the first pending one. Its object URL is made when that file
    // changes and released when it is replaced, removed or the page goes away.
    const syncModelPreview = (firstModel) => {
        if (modelPreviewRef.current.file === firstModel) return;
        revokeModelPreview();
        if (firstModel && isMountedRef.current) {
            modelPreviewRef.current = { file: firstModel, url: URL.createObjectURL(firstModel) };
        }
        setPendingModelPreviewUrl(modelPreviewRef.current.url);
    };

    const commitPendingFiles = (next) => {
        pendingFilesRef.current = next;
        setPendingFiles(next);
        syncModelPreview(next.model[0]?.file ?? null);
    };

    const reportRejections = (rejected) => {
        rejected.slice(0, MAX_REJECTION_TOASTS).forEach(({ file, reason }) => {
            const text = reason || 'This file cannot be added.';
            // Name the file when the reason does not, so one rejection among many picked files can be traced
            toast.error(text.includes(file.name) ? text : `${file.name}: ${text}`);
        });
        const unreported = rejected.length - MAX_REJECTION_TOASTS;
        if (unreported > 0) {
            toast.error(`${unreported} more ${unreported === 1 ? 'file was' : 'files were'} not added.`);
        }
    };

    const addFiles = (kind, fileList) => {
        isDirtyRef.current = true;
        if (!FILE_FIELDS[kind]) return;
        const picked = Array.from(fileList || []).filter((file) => !isSkippedInFolder(file));
        if (picked.length === 0) return;

        // A file picked again under a path already pending takes the place of the earlier pick
        const incoming = new Map(picked.map((file) => [relativePathOf(file, kind), file]));
        const current = pendingFilesRef.current;
        const otherPending = FILE_KIND_LIST.flatMap((k) => current[k].filter((entry) => k !== kind || !incoming.has(entry.path)));
        // The caps count the saved files that survive the save: not marked for removal, and not replaced
        // by an upload to the same path (the server replaces those)
        const uploadPaths = new Set([...otherPending.map((entry) => entry.path), ...incoming.keys()]);
        const keptSaved = existingFiles.filter((file) => !removedFileIds.has(file.id) && !uploadPaths.has(file.path));

        const { accepted, rejected } = validateNewFiles(kind, [...incoming.values()], {
            existing: keptSaved,
            pendingAdds: otherPending.map((entry) => entry.file),
        });
        reportRejections(rejected);
        if (accepted.length === 0) return;

        const added = accepted
            .map((file) => ({ id: nextLocalFileIdRef.current++, file, path: relativePathOf(file, kind) }))
            .sort((a, b) => a.path.localeCompare(b.path));
        const addedByPath = new Map(added.map((entry) => [entry.path, entry]));
        const earlierPaths = new Set(current[kind].map((entry) => entry.path));
        commitPendingFiles({
            ...current,
            [kind]: [
                ...current[kind].map((entry) => addedByPath.get(entry.path) ?? entry),
                ...added.filter((entry) => !earlierPaths.has(entry.path)),
            ],
        });
    };

    const removePendingFile = (kind, localId) => {
        isDirtyRef.current = true;
        const current = pendingFilesRef.current;
        if (!current[kind]) return;
        commitPendingFiles({ ...current, [kind]: current[kind].filter((entry) => entry.id !== localId) });
    };

    // Marks a saved file for removal on save, or keeps it again
    const toggleRemoveExisting = (fileId) => {
        isDirtyRef.current = true;
        setRemovedFileIds((prev) => {
            const next = new Set(prev);
            if (next.has(fileId)) {
                next.delete(fileId);
            } else {
                next.add(fileId);
            }
            return next;
        });
    };

    // The page hands over a frame of the 3D model once its viewer has drawn it. That frame becomes the
    // cover only while the project has no cover of its own (a saved one or one the student picked).
    const setCoverFromModelSnapshot = useCallback((blob) => {
        if (!blob || customCoverRef.current || !isMountedRef.current) return false;
        const extension = SNAPSHOT_EXTENSIONS[blob.type] || 'png';
        const cover = new File([blob], `model_cover.${extension}`, { type: blob.type || 'image/png' });
        setProjectImage(cover);
        setPreviewFromFile(cover);
        videoCoverRef.current = null;
        toast.success('Made a cover image from your 3D model!');
        return true;
    }, [setPreviewFromFile]);

    // What the project will hold once saved, per kind: the saved files it keeps plus the pending ones
    const pendingPaths = new Set(FILE_KIND_LIST.flatMap((kind) => pendingFiles[kind].map((entry) => entry.path)));
    const fileCounts = { model: pendingFiles.model.length, source: pendingFiles.source.length, asset: pendingFiles.asset.length };
    existingFiles.forEach((file) => {
        if (file.kind in fileCounts && !removedFileIds.has(file.id) && !pendingPaths.has(file.path)) {
            fileCounts[file.kind] += 1;
        }
    });
    const effectiveProjectType = fileCounts.model > 0 ? '3d' : projectType;

    // An admin works on a student's project, so they go back to that student's profile
    const profilePath = () => {
        if (currentUser?.role === 'admin' && projectData.student_id) {
            const student = students.find(s => String(s.id) === String(projectData.student_id));
            if (student?.slug) return `/profile/${student.slug}`;
        }
        return '/profile';
    };

    const handleCancel = async () => {
        if (isDirtyRef.current && !await showConfirm('Discard your changes?', { title: 'Discard Changes', confirmText: 'Discard', destructive: true })) return;
        navigate(profilePath());
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (submitInFlightRef.current) return;
        submitInFlightRef.current = true;
        setIsSaving(true);

        const formData = new FormData();
        Object.entries(projectData).forEach(([key, value]) => {
            // An upload may have finished since the page loaded: an untouched link must not replace its URL
            if (key === 'video_url' && projectId && value === loadedVideoUrlRef.current) return;
            if (value !== undefined && value !== null) {
                formData.append(key, value);
            }
        });
        formData.append('project_type', effectiveProjectType);

        // Link the project to its template so renaming it later can't break the link.
        // A custom project is only sent explicitly (as "null") when editing, to clear a link;
        // on create the server links exact name matches itself.
        const templateId = selectedTemplate !== 'custom'
            ? templates[selectedTemplate]?.id
            : (!templateChangedRef.current && initialTemplateIdRef.current != null ? initialTemplateIdRef.current : null);
        if (templateId != null) {
            formData.append('template_id', templateId);
        } else if (projectId && (templateChangedRef.current || Object.keys(templates).length > 0)) {
            formData.append('template_id', 'null');
        }

        if (projectImage) formData.append('project_image', projectImage);
        // The part's file name carries the path inside the project, so an uploaded folder keeps its layout
        FILE_KIND_LIST.forEach((kind) => {
            pendingFiles[kind].forEach(({ file, path }) => formData.append(FILE_FIELDS[kind], file, path));
        });
        removedFileIds.forEach((id) => formData.append('remove_file_ids', id));

        // Only a save that carries files can take long enough for its progress to be worth showing
        const sendsFiles = Boolean(projectImage) || FILE_KIND_LIST.some((kind) => pendingFiles[kind].length > 0);
        const trackUpload = (event) => {
            if (event.total) setUploadProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        };
        if (sendsFiles) setUploadProgress(0);

        try {
            const url = projectId ? `/user/project/edit/${projectId}` : '/user/project/new';
            const isResubmit = projectData.status === 'rejected';
            const response = sendsFiles
                ? await client.post(url, formData, { onUploadProgress: trackUpload })
                : await client.post(url, formData);

            if (response.data.status === 'success') {
                const savedProjectId = projectId || response.data.data?.project_id || response.data.data?.project?.id;
                let videoAccepted = Boolean(response.data.data?.video_processing);
                let videoRejected = false;
                if (projectVideo && savedProjectId) {
                    const videoFormData = new FormData();
                    videoFormData.append('action', 'upload_video');
                    videoFormData.append('project_video', projectVideo);
                    setUploadProgress(0);
                    try {
                        await client.post(`/user/project/edit/${savedProjectId}`, videoFormData, { onUploadProgress: trackUpload });
                        videoAccepted = true;
                    } catch (err) {
                        console.error('Video upload error:', err);
                        videoRejected = true;
                        toast.error(getErrorMessage(err, 'Video upload failed, but your project was saved.'));
                    }
                }

                // A rejected video already got its own error toast, which says the project was saved
                if (!videoRejected) {
                    if (videoAccepted) {
                        toast.success(isResubmit ? 'Project resubmitted! Your video is being processed in the background.' : 'Project saved! Your video is being processed in the background.');
                    } else {
                        toast.success(isResubmit ? 'Project resubmitted for review!' : (projectId ? 'Project updated!' : 'Project created!'));
                    }
                }

                if (currentUser?.role === 'admin' && projectData.student_id) {
                    const student = students.find(s => String(s.id) === String(projectData.student_id));
                    if (student?.slug) {
                        navigate(`/profile/${student.slug}`);
                        return;
                    }
                }

                navigate(profilePath());
            } else {
                toast.error(getErrorMessage({ response }, 'Failed to save project.'));
            }
        } catch (error) {
            console.error('Save error:', error);
            toast.error(getErrorMessage(error, 'An error occurred.'));
        } finally {
            submitInFlightRef.current = false;
            setIsSaving(false);
            setUploadProgress(null);
        }
    };

    const clearProjectVideo = () => {
        setProjectVideo(null);
        // A cover made from that video goes with it; one the student picked stays
        if (videoCoverRef.current && !customCoverRef.current) {
            setProjectImage(null);
            revokePreviewBlob();
            setImagePreview(videoCoverRef.current.previous);
        }
        videoCoverRef.current = null;
    };

    const handleDelete = async () => {
        if (!await showConfirm('Are you sure you want to delete this project?', { title: 'Delete Project', destructive: true })) return;
        
        setIsSaving(true);
        try {
            const formData = new FormData();
            formData.append('action', 'delete');
            const response = await client.post(`/user/project/edit/${projectId}`, formData);
            if (response.data.status === 'success') {
                
                
                navigate(profilePath());
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to delete project.'));
        } finally {
            setIsSaving(false);
        }
    };

    return {
        projectId,
        projectData,
        students,
        templates,
        selectedTemplate,
        isLoading,
        isSaving,
        imagePreview,
        projectVideo,
        isCustomImage,
        error,
        retryLoad,
        projectType: effectiveProjectType,
        setProjectType,
        existingFiles,
        pendingFiles,
        removedFileIds,
        fileCounts,
        pendingModelPreviewUrl,
        uploadProgress,
        videoStatus,
        handleInputChange,
        handleTemplateChange,
        handleFileChange,
        handleRecordedVideo,
        clearProjectVideo,
        addFiles,
        removePendingFile,
        toggleRemoveExisting,
        setCoverFromModelSnapshot,
        handleSubmit,
        handleDelete,
        handleCancel,
        adjustTextareaHeight
    };
};
