import React, { useState, useEffect, useCallback, useRef } from 'react';
import { 
    Inbox,
    FolderKanban,
    Award,
    Users,
    ArrowLeftRight,
    CalendarCheck,
    CheckCircle,
    XCircle,
    MessageSquare,
    Download,
    ExternalLink,
    Clock,
    User,
    Hash,
    AlertCircle,
    Sliders,
    Eye,
    TrendingUp,
    ChevronDown,
    ChevronUp,
    Edit,
    RotateCcw,
    Box,
    Sparkles,
    Copy,
    Check
} from 'lucide-react';
import client from '../../api/client';
import toast from 'react-hot-toast';
import adminCache from '../../utils/adminCache';
import { getApiUrl } from '../../utils/apiUrl';
import { getErrorMessage } from '../../utils/apiError';
import { showConfirm } from '../../utils/confirm';
import { downloadFile } from '../../utils/downloadFile';
import { formatStaticUrl } from '../../utils/formatters';
import { safeUrl } from '../../utils/safeUrl';
import { groupProjectFiles, primaryModelFile, projectFileUrl } from '../../utils/projectFiles';
import './ToReview.css';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import Modal from '../../components/common/Modal';
import Skeleton from '../../components/common/Skeleton';
import SmartImage from '../../components/common/SmartImage';
import ModelViewer from '../../components/common/ModelViewer';
import ProjectFileBrowser from '../../components/common/ProjectFileBrowser';
import AssetGallery from '../../components/common/AssetGallery';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useFocusAfterRemoval from '../../hooks/useFocusAfterRemoval';

// A timestamp can be missing (submitted_at is nullable on certificates); new Date(null/undefined) would show a bogus date.
const formatSubmittedAt = (value) => (value ? new Date(value).toLocaleString() : 'Unknown date');

// The certificate PDF is served by the API host, whose X-Frame-Options forbid framing it from the frontend's
// host, so the PDF is fetched (the API client sends the session cookie) and framed from a blob: URL instead.
// The PDF is only fetched once its card scrolls near the viewport, so a long queue does not download every file at once.
const CertificatePreview = ({ certId }) => {
    const [pdfUrl, setPdfUrl] = useState(null);
    const [failed, setFailed] = useState(false);
    const placeholderRef = useRef(null);
    const [nearViewport, setNearViewport] = useState(typeof IntersectionObserver === 'undefined');

    useEffect(() => {
        if (nearViewport || !placeholderRef.current) return undefined;
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
                setNearViewport(true);
                observer.disconnect();
            }
        }, { rootMargin: '200px' });
        observer.observe(placeholderRef.current);
        return () => observer.disconnect();
    }, [nearViewport]);

    useEffect(() => {
        if (!nearViewport) return undefined;
        const controller = new AbortController();
        let objectUrl = null;
        let cancelled = false;
        client.get(`/api/achievements/view_certificate/${certId}`, { responseType: 'blob', signal: controller.signal })
            .then((response) => {
                if (cancelled) return;
                objectUrl = URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' }));
                setPdfUrl(objectUrl);
            })
            .catch(() => {
                if (!cancelled) setFailed(true);
            });
        return () => {
            cancelled = true;
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [certId, nearViewport]);

    if (failed) {
        return (
            <div className="cert-preview-placeholder">
                <AlertCircle size={20} aria-hidden="true" />
                <span>Preview unavailable</span>
            </div>
        );
    }
    if (!pdfUrl) {
        return <div ref={placeholderRef} className="cert-preview-placeholder" role="status" aria-label="Loading certificate preview" />;
    }
    return (
        <iframe
            src={`${pdfUrl}#toolbar=0&navpanes=0&scrollbar=0`}
            title="Certificate Preview"
            frameBorder="0"
            scrolling="no"
            tabIndex="-1"
        ></iframe>
    );
};

// A collapsible block in the style of the code-snippet toggle. Its content is mounted only while it is open, so the
// 3D viewer (which loads three.js) and the file browser (one request per file) cost nothing for cards nobody expands.
const ReviewSection = ({ label, isOpen, onToggle, children }) => (
    <div className="collapsible-code">
        <button type="button" className="code-toggle-btn" aria-expanded={isOpen} onClick={onToggle}>
            <span>{label}</span>
            {isOpen ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        </button>
        {isOpen && <div className="review-section-body">{children}</div>}
    </div>
);

// Subtle icon button that copies `text`; the check icon confirms for a moment instead of a toast.
const CopyButton = ({ text, label }) => {
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (!copied) return undefined;
        const timer = setTimeout(() => setCopied(false), 1500);
        return () => clearTimeout(timer);
    }, [copied]);

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
        } catch {
            toast.error('Copy failed');
        }
    };

    return (
        <button type="button" className="review-copy-btn" onClick={handleCopy} aria-label={copied ? 'Copied' : label} title={copied ? 'Copied' : label}>
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        </button>
    );
};

// Key parts a project is flagged for lacking. Source files count as code, so an uploaded project is not flagged for
// lacking a pasted snippet; a 3D project is judged on its model instead. A payload without project_type (an older
// cached one) is a code project.
const projectIssues = (p) => {
    const files = p.files || [];
    const is3d = p.project_type === '3d';
    const { sources } = groupProjectFiles(files);
    return {
        missingCode: !is3d && !p.code_snippet && !p.github_link && sources.length === 0,
        missingModel: is3d && !primaryModelFile(files),
        missingVideo: !p.video_url,
    };
};

const SECTION_LABELS = {
    messages: 'Parent Messages',
    projects: 'Projects',
    certificates: 'Certificates',
    users: 'Account Signups',
    trades: 'Duck Trades',
    courses: 'Course Requests'
};

const hasProjectIssues = (p) => Object.values(projectIssues(p)).some(Boolean);

const ToReview = () => {
    useDocumentTitle('To review · Admin');
    const cachedReview = adminCache.get('admin_to_review');

    const [projects, setProjects] = useState(() => cachedReview?.projects || []);
    const [certificates, setCertificates] = useState(() => cachedReview?.certificates || []);
    const [pendingUsers, setPendingUsers] = useState(() => cachedReview?.pendingUsers || []);
    const [trades, setTrades] = useState(() => cachedReview?.trades || []);
    const [courseRequests, setCourseRequests] = useState(() => cachedReview?.courseRequests || []);
    const [parentMessages, setParentMessages] = useState(() => cachedReview?.parentMessages || []);
    // The list comes a page at a time: how many pending messages the server holds beyond the loaded ones
    const [olderMessages, setOlderMessages] = useState(() => cachedReview?.olderMessages || 0);

    const [classrooms, setClassrooms] = useState(() => cachedReview?.classrooms || []);
    const [courses, setCourses] = useState(() => cachedReview?.courses || []);

    const [isLoading, setIsLoading] = useState(() => !cachedReview);
    const [failedSections, setFailedSections] = useState([]);
    const [activeTab, setActiveTab] = useState('all');
    const [isProcessing, setIsProcessing] = useState(null);
    // Projects with a comment being generated; several can run at once
    const [generatingIds, setGeneratingIds] = useState(() => new Set());
    // Which bulk run is going ('bulk-user' or 'bulk-trade'). Kept apart from isProcessing, which card actions reset.
    const [bulkRunning, setBulkRunning] = useState(null);

    const [projectComments, setProjectComments] = useState({});
    const [projectRewards, setProjectRewards] = useState({});
    const [selectedClassrooms, setSelectedClassrooms] = useState({});
    const [selectedCourses, setSelectedCourses] = useState({});
    const [expandedSections, setExpandedSections] = useState({});

    const [selectedUsers, setSelectedUsers] = useState(new Set());
    const [selectedTrades, setSelectedTrades] = useState(new Set());
    // Bulk actions use only what is still listed: an item handled on its own card leaves
    // the list but its id stays in the Set above.
    const selectedUserIds = pendingUsers.filter(u => selectedUsers.has(u.id)).map(u => u.id);
    const selectedTradeIds = trades.filter(t => selectedTrades.has(t.id)).map(t => t.id);

    // Certificate waiting for a rejection reason; the reason modal is open while this is set.
    const [rejectingCertId, setRejectingCertId] = useState(null);
    const [rejectReason, setRejectReason] = useState('');

    // A handled card is removed along with the button that had focus.
    const feedRef = useRef(null);
    const queueTabsRef = useRef(null);
    const keepFocus = useFocusAfterRemoval(feedRef, () => queueTabsRef.current?.querySelector('[aria-pressed="true"]'));

    const fetchAllData = useCallback(async () => {
        const cached = adminCache.get('admin_to_review');
        if (cached) {
            setIsLoading(false);
        } else {
            setIsLoading(true);
        }

        try {
            const results = await Promise.allSettled([
                client.get('/api/achievements/admin/certificates'),
                client.get('/api/admin/manage-projects?filter=pending'),
                client.get('/api/admin/pending_users'),
                client.get('/api/admin/pending_trades'),
                client.get('/api/course-requests/pending'),
                client.get('/api/admin/crud/classroom'),
                client.get('/api/admin/crud/course'),
                client.get('/api/admin/parent-messages?status=pending')
            ]);
            const failed = [];
            // A failed request keeps what the section already held and is reported, never read as empty.
            const take = (index, section) => {
                const result = results[index];
                if (result.status === 'fulfilled') return result.value;
                if (!failed.includes(section)) failed.push(section);
                return null;
            };
            const certsRes = take(0, 'certificates');
            const projectsRes = take(1, 'projects');
            const usersRes = take(2, 'users');
            const tradesRes = take(3, 'trades');
            const courseRes = take(4, 'courses');
            const classroomsRes = take(5, 'courses');
            const coursesRes = take(6, 'courses');
            const parentMessagesRes = take(7, 'messages');

            const newCerts = certsRes ? (certsRes.data.data?.certificates || []) : cached?.certificates;
            const newProjects = projectsRes ? (projectsRes.data.data?.projects || []) : cached?.projects;
            const newUsers = usersRes ? (usersRes.data.data?.users || []) : cached?.pendingUsers;
            const newTrades = tradesRes ? (tradesRes.data.data?.trades || []) : cached?.trades;
            const newRequests = courseRes ? (courseRes.data.requests || courseRes.data.data?.requests || []) : cached?.courseRequests;
            const newParentMessages = parentMessagesRes
                ? (parentMessagesRes.data?.data?.messages || parentMessagesRes.data?.messages || [])
                : cached?.parentMessages;
            const messageTotal = parentMessagesRes?.data?.data?.total;
            const newOlderMessages = parentMessagesRes
                ? Math.max(0, (messageTotal ?? 0) - newParentMessages.length)
                : cached?.olderMessages;
            const clList = classroomsRes ? (classroomsRes.data.data || []) : (cached?.classrooms || []);
            const coList = coursesRes ? (coursesRes.data.data || []) : (cached?.courses || []);

            if (newCerts) setCertificates(newCerts);
            if (newProjects) setProjects(newProjects);
            if (newUsers) setPendingUsers(newUsers);
            if (newTrades) setTrades(newTrades);
            if (newRequests) setCourseRequests(newRequests);
            if (newParentMessages) setParentMessages(newParentMessages);
            if (parentMessagesRes) setOlderMessages(newOlderMessages);
            if (classroomsRes) setClassrooms(clList);
            if (coursesRes) setCourses(coList);
            setFailedSections(failed);

            if (failed.length > 0) {
                toast.error(`Failed to load ${failed.map(f => SECTION_LABELS[f]).join(', ')}.`);
            } else {
                adminCache.set('admin_to_review', {
                    certificates: newCerts,
                    projects: newProjects,
                    pendingUsers: newUsers,
                    trades: newTrades,
                    courseRequests: newRequests,
                    parentMessages: newParentMessages,
                    olderMessages: newOlderMessages,
                    classrooms: clList,
                    courses: coList
                });
            }

            const initialClassrooms = {};
            const initialCourses = {};
            courseRes?.data.requests?.forEach(req => {
                if (req.student_classrooms && req.student_classrooms.length > 0) {
                    const studentClassroomIds = req.student_classrooms.map(c => c.id);
                    const matched = clList.find(cl => studentClassroomIds.includes(cl.id));
                    initialClassrooms[req.id] = matched ? matched.id : (clList[0]?.id || '');
                } else {
                    initialClassrooms[req.id] = clList[0]?.id || '';
                }
                
                if (req.requested_course_id && coList.some(c => c.id === req.requested_course_id)) {
                    initialCourses[req.id] = req.requested_course_id;
                } else {
                    initialCourses[req.id] = coList[0]?.id || '';
                }
            });
            if (courseRes) {
                setSelectedClassrooms(initialClassrooms);
                setSelectedCourses(initialCourses);
            }

        } catch (error) {
            console.error("Error loading pending items", error);
            toast.error("Failed to load review workspace items.");
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchAllData();
    }, [fetchAllData]);

    const handleProjectReview = async (projectId, action) => {
        const comment = projectComments[projectId] || '';
        const reward = projectRewards[projectId] !== undefined ? projectRewards[projectId] : 0.006;

        if (!comment.trim()) {
            toast.error(action === 'approve'
                ? 'Please provide teacher feedback comment before approving.'
                : 'Please provide a reason before requesting a revision.');
            return;
        }

        if (!await showConfirm(
            action === 'approve'
                ? `Approve this project and award ${Number(reward).toFixed(4)} packets?`
                : 'Send this project back for revision? Any packets already awarded will be retracted.',
            {
                title: action === 'approve' ? 'Approve Project' : 'Request Revision',
                confirmText: action === 'approve' ? 'Approve' : 'Request Revision',
                destructive: action === 'reject'
            }
        )) return;

        setIsProcessing(`project-${projectId}`);
        try {
            const response = await client.post(`/api/admin/handle-project-review/${projectId}`, {
                action,
                teacher_comment: comment,
                packet_reward: parseFloat(reward)
            });

            if (response.data.status === 'success') {
                if (action === 'approve' && response.data.challenge_completed === true) {
                    toast.success('Project approved — 3D challenge completed!');
                }
                if (action === 'approve' && response.data.challenge_failed === true) {
                    toast.error('Project approved, but its challenge could not be completed.');
                }
                adminCache.invalidate('admin_to_review');
                keepFocus(`project-${projectId}`);
                setProjects(prev => prev.filter(p => p.id !== projectId));
                setProjectComments(prev => { const copy = {...prev}; delete copy[projectId]; return copy; });
                setProjectRewards(prev => { const copy = {...prev}; delete copy[projectId]; return copy; });
            }
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to review project.'));
        } finally {
            setIsProcessing(null);
        }
    };

    const handleGenerateComment = async (projectId) => {
        if (projectComments[projectId]?.trim() && !await showConfirm(
            'Replace the feedback you have typed with a generated comment?',
            { title: 'Generate Comment', confirmText: 'Replace' }
        )) return;

        setGeneratingIds(prev => new Set(prev).add(projectId));
        try {
            const response = await client.post(`/api/admin/generate-project-comment/${projectId}`);
            const comment = response.data?.data?.comment;
            if (!comment) throw new Error('Empty comment');
            setProjectComments(prev => ({ ...prev, [projectId]: comment }));
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to generate comment.'));
        } finally {
            setGeneratingIds(prev => {
                const next = new Set(prev);
                next.delete(projectId);
                return next;
            });
        }
    };

    const handleCertificateReview = async (certId, action = 'approve') => {
        if (action === 'reject') {
            // The optional reason is collected in a modal; closing it cancels the rejection.
            setRejectReason('');
            setRejectingCertId(certId);
            return;
        }

        if (!await showConfirm('Mark this certificate as reviewed and approved? The student will be notified and this cannot be undone.', { title: 'Approve Certificate', confirmText: 'Approve' })) return;
        setIsProcessing(`cert-${certId}`);
        try {
            const response = await client.post(`/api/achievements/admin/certificates/reviewed/${certId}`);
            if (response.data.status === 'success') {
                adminCache.invalidate('admin_to_review');
                keepFocus(`cert-${certId}`);
                setCertificates(prev => prev.filter(c => c.id !== certId));
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to approve certificate.'));
        } finally {
            setIsProcessing(null);
        }
    };

    const submitCertificateRejection = async () => {
        const certId = rejectingCertId;
        const review_note = rejectReason.trim() || undefined;
        setRejectingCertId(null);
        setIsProcessing(`cert-${certId}`);
        try {
            const response = await client.post(`/api/achievements/admin/certificates/reject/${certId}`, { review_note });
            if (response.data.status === 'success') {
                adminCache.invalidate('admin_to_review');
                keepFocus(`cert-${certId}`);
                setCertificates(prev => prev.filter(c => c.id !== certId));
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to reject certificate.'));
        } finally {
            setIsProcessing(null);
        }
    };

    const handleCertificateDownload = async (url, fallbackName) => {
        try {
            await downloadFile(url, fallbackName);
        } catch (error) {
            toast.error(error.message);
        }
    };

    const handleApproveAllCertificates = async () => {
        if (!await showConfirm("Are you sure you want to mark all pending certificates as reviewed?", { title: 'Review All Certificates', confirmText: 'Review All' })) return;
        setIsProcessing('cert-all');
        try {
            const response = await client.post('/api/achievements/admin/certificates/reviewed/all');
            if (response.data.status === 'success') {
                adminCache.invalidate('admin_to_review');
                setCertificates([]); 
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to mark all as reviewed.'));
        } finally {
            setIsProcessing(null);
        }
    };

    // Bulk runs skip the per-item toasts and report what failed, with the server's reasons, in one toast.
    const reportBulkFailures = (failures, total, noun) => {
        if (failures.length === 0) return;
        const reasons = [...new Set(failures.map(f => f.reason))].join('; ');
        toast.error(`${failures.length} of ${total} ${noun} could not be processed: ${reasons}`);
    };

    // 3. User Signup Review Actions
    // Resolves to null on success (or when the admin cancels), otherwise to the failure reason.
    const handleUserApproval = async (userId, action, isBulk = false) => {
        if (!isBulk && action === 'reject' && !await showConfirm('Are you sure you want to reject and delete this user?', { title: 'Reject User', destructive: true })) return null;
        if (!isBulk) setIsProcessing(`user-${userId}`);
        const endpoint = action === 'approve' ? `approve_user/${userId}` : `reject_user/${userId}`;

        try {
            const response = await client.post(`/api/admin/${endpoint}`);
            if (response.data.status === 'success') {
                adminCache.invalidate('admin_to_review');
                if (!isBulk) keepFocus(`user-${userId}`);
                setPendingUsers(prev => prev.filter(u => u.id !== userId));
            }
            return null;
        } catch (error) {
            const reason = getErrorMessage(error, `Failed to ${action} user.`);
            if (!isBulk) toast.error(reason);
            return reason;
        } finally {
            if (!isBulk) setIsProcessing(null);
        }
    };

    const handleBulkUserApproval = async (action) => {
        if (selectedUserIds.length === 0) return;
        const count = selectedUserIds.length;
        if (action === 'reject' && !await showConfirm(`Are you sure you want to reject and delete ${count} ${count === 1 ? 'user' : 'users'}?`, { title: 'Reject Users', destructive: true })) return;
        
        setBulkRunning('bulk-user');
        const ids = selectedUserIds;
        const failures = [];
        for (const id of ids) {
            const reason = await handleUserApproval(id, action, true);
            if (reason) failures.push({ id, reason });
        }
        reportBulkFailures(failures, ids.length, 'users');

        // Anything that failed stays selected so it can be retried.
        setSelectedUsers(new Set(failures.map(f => f.id)));
        setBulkRunning(null);
    };

    // 4. Duck Trade Review Actions
    // Resolves to null on success (or when the admin cancels), otherwise to the failure reason.
    // Bulk runs are confirmed once up front by handleBulkTradeApproval.
    const handleTradeApproval = async (tradeId, action, isBulk = false) => {
        if (!isBulk && !await showConfirm(
            action === 'approve'
                ? 'Approve this trade? The student\'s duck balance will be debited.'
                : 'Reject this trade? This cannot be undone.',
            {
                title: action === 'approve' ? 'Approve Trade' : 'Reject Trade',
                confirmText: action === 'approve' ? 'Approve' : 'Reject',
                destructive: action === 'reject'
            }
        )) return null;
        if (!isBulk) setIsProcessing(`trade-${tradeId}`);
        const formData = new FormData();
        formData.append('trade_id', tradeId);
        formData.append('action', action);

        try {
            const response = await client.post('/api/admin/trade_action', formData);
            if (response.data.status === 'success') {
                adminCache.invalidate('admin_to_review');
                if (!isBulk) keepFocus(`trade-${tradeId}`);
                setTrades(prev => prev.filter(t => t.id !== tradeId));
            }
            return null;
        } catch (error) {
            const reason = getErrorMessage(error, 'Failed to process trade.');
            // Handled elsewhere or gone: the card is stale, so drop it
            const status = error.response?.status;
            if (status === 404 || (status === 400 && /already been processed/i.test(reason))) {
                adminCache.invalidate('admin_to_review');
                setTrades(prev => prev.filter(t => t.id !== tradeId));
            }
            if (!isBulk) toast.error(reason);
            return reason;
        } finally {
            if (!isBulk) setIsProcessing(null);
        }
    };

    const handleBulkTradeApproval = async (action) => {
        if (selectedTradeIds.length === 0) return;

        const count = selectedTradeIds.length;
        const noun = count === 1 ? 'trade' : 'trades';
        if (!await showConfirm(
            action === 'approve'
                ? `Approve ${count} ${noun}? Each student's duck balance will be debited.`
                : `Reject ${count} ${noun}? This cannot be undone.`,
            {
                title: action === 'approve' ? 'Approve Trades' : 'Reject Trades',
                confirmText: action === 'approve' ? 'Approve Selected' : 'Reject Selected',
                destructive: action === 'reject'
            }
        )) return;

        setBulkRunning('bulk-trade');
        const ids = selectedTradeIds;
        const failures = [];
        for (const id of ids) {
            const reason = await handleTradeApproval(id, action, true);
            if (reason) failures.push({ id, reason });
        }
        reportBulkFailures(failures, ids.length, 'trades');

        // Anything that failed stays selected so it can be retried.
        setSelectedTrades(new Set(failures.map(f => f.id)));
        setBulkRunning(null);
    };


    const handleCourseApproval = async (requestId, action) => {
        setIsProcessing(`course-${requestId}`);

        try {
            if (action === 'approve') {
                const classroom_id = selectedClassrooms[requestId];
                const course_id = selectedCourses[requestId];
                if (!classroom_id || !course_id) {
                    toast.error('Classroom and Course must be selected.');
                    setIsProcessing(null);
                    return;
                }

                const response = await client.post(`/api/course-requests/${requestId}/approve`, {
                    classroom_id,
                    course_id
                });
                if (response.data.success) {
                    adminCache.invalidate('admin_to_review');
                    keepFocus(`course-${requestId}`);
                    setCourseRequests(prev => prev.filter(r => r.id !== requestId));
                }
            } else {
                if (!await showConfirm('Are you sure you want to reject this request?', { title: 'Reject Request', destructive: true })) {
                    setIsProcessing(null);
                    return;
                }
                const response = await client.post(`/api/course-requests/${requestId}/reject`);
                if (response.data.success) {
                    
                    keepFocus(`course-${requestId}`);
                    setCourseRequests(prev => prev.filter(r => r.id !== requestId));
                }
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to process course request.'));
        } finally {
            setIsProcessing(null);
        }
    };

    const loadOlderMessages = async () => {
        setIsProcessing('older-messages');
        try {
            // Resolved messages leave both lists, so the loaded count is where the next page starts
            const response = await client.get(`/api/admin/parent-messages?status=pending&offset=${parentMessages.length}`);
            const page = response.data?.data?.messages || [];
            const known = new Set(parentMessages.map(m => m.id));
            const merged = [...parentMessages, ...page.filter(m => !known.has(m.id))];
            setParentMessages(merged);
            setOlderMessages(page.length ? Math.max(0, (response.data?.data?.total ?? 0) - merged.length) : 0);
            adminCache.invalidate('admin_to_review');
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to load parent messages.'));
        } finally {
            setIsProcessing(null);
        }
    };

    const handleResolveParentMessage = async (msgId) => {
        setIsProcessing(`message-${msgId}`);
        try {
            const response = await client.post(`/api/admin/parent-messages/${msgId}/resolve`);
            if (response.data?.status === 'success' || response.data?.message) {
                toast.success('Parent message marked as resolved.');
                keepFocus(`parent-msg-${msgId}`);
                setParentMessages(prev => prev.filter(m => m.id !== msgId));
                adminCache.invalidate('admin_to_review');
            }
        } catch (error) {
            if (error.response?.status === 404) {
                // Message no longer exists (already resolved or deleted) - drop the stale card.
                keepFocus(`parent-msg-${msgId}`);
                setParentMessages(prev => prev.filter(m => m.id !== msgId));
                adminCache.invalidate('admin_to_review');
            }
            toast.error(getErrorMessage(error, 'Failed to resolve parent message.'));
        } finally {
            setIsProcessing(null);
        }
    };

    const formatBits = (bits) => {
        if (!bits || !Array.isArray(bits)) return '0000 0000';
        const paddedBits = [...bits];
        while (paddedBits.length < 8) paddedBits.push(0);
        const reversed = paddedBits.reverse();
        return `${reversed.slice(0, 4).join('')} ${reversed.slice(4, 8).join('')}`;
    };

    const calculateDecimal = (bits) => {
        if (!bits || !Array.isArray(bits)) return 0;
        return bits.reduce((acc, bit, idx) => acc + (Number(bit) || 0) * Math.pow(2, idx), 0);
    };

    const hasBytes = (bytes) => {
        if (!bytes || !Array.isArray(bytes)) return false;
        return bytes.some(b => b === 1);
    };


    const tabs = [
        { id: 'all', label: 'All Items', icon: Inbox, count: projects.length + certificates.length + pendingUsers.length + trades.length + courseRequests.length + parentMessages.length + olderMessages },
        { id: 'messages', label: 'Parent Messages', icon: MessageSquare, count: parentMessages.length + olderMessages },
        { id: 'projects', label: 'Projects', icon: FolderKanban, count: projects.length },
        { id: 'certificates', label: 'Certificates', icon: Award, count: certificates.length },
        { id: 'users', label: 'Account Signups', icon: Users, count: pendingUsers.length },
        { id: 'trades', label: 'Duck Trades', icon: ArrowLeftRight, count: trades.length },
        { id: 'courses', label: 'Course Requests', icon: CalendarCheck, count: courseRequests.length }
    ];

    const getUnifiedList = () => {
        const unified = [];

        projects.forEach(p => unified.push({ ...p, type: 'project', key: `project-${p.id}`, timestamp: p.submitted_at || p.created_at || new Date().toISOString() }));
        certificates.forEach(c => unified.push({ ...c, type: 'certificate', key: `cert-${c.id}`, timestamp: c.submitted_at || new Date().toISOString() }));
        pendingUsers.forEach(u => unified.push({ ...u, type: 'user', key: `user-${u.id}`, timestamp: new Date().toISOString() })); // default fallback
        trades.forEach(t => unified.push({ ...t, type: 'trade', key: `trade-${t.id}`, timestamp: t.timestamp || new Date().toISOString() }));
        courseRequests.forEach(r => unified.push({ ...r, type: 'course', key: `course-${r.id}`, timestamp: r.created_at || new Date().toISOString() }));
        parentMessages.forEach(m => unified.push({ ...m, type: 'parent_message', key: `parent-msg-${m.id}`, timestamp: m.created_at || new Date().toISOString() }));

        return unified.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    };

    const getDisplayItems = () => {
        if (activeTab === 'all') return getUnifiedList();
        if (activeTab === 'messages') return parentMessages.map(m => ({ ...m, type: 'parent_message', key: `parent-msg-${m.id}` }));
        // Projects with nothing missing first; the sort is stable, so each group keeps its incoming order.
        if (activeTab === 'projects') {
            return projects
                .map(p => ({ ...p, type: 'project', key: `project-${p.id}` }))
                .sort((a, b) => hasProjectIssues(a) - hasProjectIssues(b));
        }
        if (activeTab === 'certificates') return certificates.map(c => ({ ...c, type: 'certificate', key: `cert-${c.id}` }));
        if (activeTab === 'users') return pendingUsers.map(u => ({ ...u, type: 'user', key: `user-${u.id}` }));
        if (activeTab === 'trades') return trades.map(t => ({ ...t, type: 'trade', key: `trade-${t.id}` }));
        if (activeTab === 'courses') return courseRequests.map(r => ({ ...r, type: 'course', key: `course-${r.id}` }));
        return [];
    };

    const displayItems = getDisplayItems();
    const hasOlderMessages = olderMessages > 0 && (activeTab === 'all' || activeTab === 'messages');
    const failedHere = failedSections.filter(f => activeTab === 'all' || f === activeTab);

    const toggleSection = (key) => setExpandedSections(prev => ({ ...prev, [key]: !prev[key] }));

    const renderProjectCard = (p) => {
        const isExpanded = !!expandedSections[p.id];
        // Student-supplied links: only http(s) URLs (or a site-relative video path) become hrefs.
        const linkHref = safeUrl(p.link);
        const githubHref = safeUrl(p.github_link);
        const videoHref = safeUrl(p.video_url)
            || (/^\/(?![/\\])/.test(p.video_url || '') ? p.video_url : null);
        // A payload without project_type (an older cached one) is a code project.
        const is3d = p.project_type === '3d';
        const files = p.files || [];
        const { models, sources, assets } = groupProjectFiles(files);
        const primaryModel = primaryModelFile(files);
        const { missingCode, missingModel, missingVideo } = projectIssues(p);
        return (
            <div className="review-card project-review-card" key={p.key} data-focus-key={p.key}>
                <div className="review-card-header">
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <div className="card-badge badge-project">
                            <FolderKanban size={14} /> Project
                        </div>
                        {is3d && (
                            <div className="card-badge badge-project-type">
                                <Box size={14} aria-hidden="true" /> 3D
                            </div>
                        )}
                        {p.teacher_comment && (
                            <div className="card-badge badge-resubmission">
                                <RotateCcw size={13} /> Resubmitted
                            </div>
                        )}
                    </div>
                    <span className="card-time">
                        <Clock size={12} /> {new Date(p.submitted_at || p.created_at).toLocaleString()}
                    </span>
                </div>

                <div className="card-main-content">
                    <div className="student-profile">
                        <div className="avatar-placeholder">
                            <User size={18} />
                        </div>
                        <div>
                            <h4>{p.user_nickname || 'Student'}</h4>
                            <span className="student-handle">@{p.user_username || p.user_slug || `id_${p.user_id}`}</span>
                        </div>
                    </div>

                    <div className="project-header-group">
                        {p.image_url && (
                            <div className="project-thumbnail-icon">
                                <SmartImage 
                                    src={formatStaticUrl(p.image_url)} 
                                    alt="" // the heading beside it names the project
                                    className="review-preview-img" 
                                    fallbackType="project"
                                />
                            </div>
                        )}
                        <div className="project-title-area">
                            <h3 className="project-title">{p.name}</h3>
                            {p.description && <p className="project-description">{p.description}</p>}
                            <div className="project-indicators">
                                {missingCode && (
                                    <span className="missing-indicator">
                                        <AlertCircle size={12} /> Missing Code
                                    </span>
                                )}
                                {missingModel && (
                                    <span className="missing-indicator">
                                        <AlertCircle size={12} /> Missing 3D model
                                    </span>
                                )}
                                {missingVideo && (
                                    <span className="missing-indicator">
                                        <AlertCircle size={12} /> Missing Video
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className="project-links">
                        {linkHref && (
                            <a href={linkHref} target="_blank" rel="noopener noreferrer" className="project-link-btn">
                                <ExternalLink size={14} /> Live Project
                            </a>
                        )}
                        {githubHref && (
                            <a href={githubHref} target="_blank" rel="noopener noreferrer" className="project-link-btn">
                                <ExternalLink size={14} /> GitHub Repo
                            </a>
                        )}
                        {videoHref && (
                            <a href={videoHref} target="_blank" rel="noopener noreferrer" className="project-link-btn video">
                                <ExternalLink size={14} /> Watch Recording
                            </a>
                        )}
                    </div>

                    {primaryModel && (
                        <ReviewSection
                            label="3D model"
                            isOpen={!!expandedSections[`model-${p.id}`]}
                            onToggle={() => toggleSection(`model-${p.id}`)}
                        >
                            <div className="review-model-frame">
                                <ModelViewer
                                    src={projectFileUrl(primaryModel)}
                                    filename={primaryModel.name}
                                    downloadUrl={projectFileUrl(primaryModel, { download: true })}
                                    ariaLabel={`3D model of ${p.name}`}
                                    className="review-model-viewer"
                                />
                            </div>
                            <div className="review-model-downloads">
                                {models.map(model => (
                                    <a key={model.id} href={projectFileUrl(model, { download: true })} className="project-link-btn">
                                        <Download size={14} aria-hidden="true" /> Download {model.name}
                                    </a>
                                ))}
                            </div>
                        </ReviewSection>
                    )}

                    {sources.length > 0 && (
                        <ReviewSection
                            label={`Files (${sources.length})`}
                            isOpen={!!expandedSections[`files-${p.id}`]}
                            onToggle={() => toggleSection(`files-${p.id}`)}
                        >
                            <ProjectFileBrowser files={files} maxHeight="420px" />
                        </ReviewSection>
                    )}

                    {assets.length > 0 && (
                        <ReviewSection
                            label={`Assets (${assets.length})`}
                            isOpen={!!expandedSections[`assets-${p.id}`]}
                            onToggle={() => toggleSection(`assets-${p.id}`)}
                        >
                            <AssetGallery files={files} />
                        </ReviewSection>
                    )}

                    {p.code_snippet && (
                        <div className="collapsible-code">
                            <button 
                                type="button"
                                className="code-toggle-btn"
                                aria-expanded={!!isExpanded}
                                onClick={() => setExpandedSections(prev => ({ ...prev, [p.id]: !isExpanded }))}
                            >
                                <span>Code Snippet</span>
                                {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                            </button>
                            {isExpanded && (
                                <div className="copyable">
                                    <pre className="code-snippet-box">
                                        <code>{p.code_snippet}</code>
                                    </pre>
                                    <CopyButton text={p.code_snippet} label="Copy code" />
                                </div>
                            )}
                        </div>
                    )}

                    {p.video_transcript && (
                        <div className="collapsible-code">
                            <button 
                                type="button"
                                className="code-toggle-btn"
                                aria-expanded={!!expandedSections[`transcript-${p.id}`]}
                                onClick={() => setExpandedSections(prev => ({ ...prev, [`transcript-${p.id}`]: !prev[`transcript-${p.id}`] }))}
                            >
                                <span>Video Transcript</span>
                                {expandedSections[`transcript-${p.id}`] ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                            </button>
                            {expandedSections[`transcript-${p.id}`] && (
                                <div className="copyable">
                                    <div className="transcript-view">
                                        {p.video_transcript}
                                    </div>
                                    <CopyButton text={p.video_transcript} label="Copy transcript" />
                                </div>
                            )}
                        </div>
                    )}

                    {p.teacher_comment && (
                        <div className="resubmission-note-box">
                            <strong>Previous Feedback / Revision Request:</strong>
                            <p>{p.teacher_comment}</p>
                        </div>
                    )}

                    <div className="review-action-section">
                        <div className="feedback-field">
                            <div className="feedback-label-row">
                                <label htmlFor={`feedback-${p.id}`} className="field-label">Teacher Feedback (Required to Approve)</label>
                                <button
                                    type="button"
                                    className="btn-generate-comment"
                                    onClick={() => handleGenerateComment(p.id)}
                                    disabled={generatingIds.has(p.id)}
                                >
                                    <Sparkles size={13} aria-hidden="true" /> <span className="btn-label">{generatingIds.has(p.id) ? 'Generating...' : 'Generate comment'}</span>
                                </button>
                            </div>
                            <div className="input-with-icon">
                                <MessageSquare size={16} className="input-icon" />
                                <input 
                                    id={`feedback-${p.id}`}
                                    type="text" 
                                    placeholder="Good job! Your project looks great..." 
                                    value={projectComments[p.id] || ''}
                                    // The generated comment replaces the field, so nothing typed meanwhile is lost
                                    readOnly={generatingIds.has(p.id)}
                                    onChange={(e) => setProjectComments(prev => ({ ...prev, [p.id]: e.target.value }))}
                                />
                            </div>
                        </div>

                        <div className="reward-field">
                            <div className="reward-label-row">
                                <label htmlFor={`reward-${p.id}`} className="field-label">Packet Reward</label>
                                <span className="reward-value">{(projectRewards[p.id] !== undefined ? projectRewards[p.id] : 0.006).toFixed(4)} packets</span>
                            </div>
                            <div className="slider-container">
                                <Sliders size={16} className="slider-icon" />
                                <input 
                                    id={`reward-${p.id}`}
                                    type="range" 
                                    min="0.0000" 
                                    max="0.0500" 
                                    step="0.0001" 
                                    value={projectRewards[p.id] !== undefined ? projectRewards[p.id] : 0.006}
                                    onChange={(e) => setProjectRewards(prev => ({ ...prev, [p.id]: parseFloat(e.target.value) }))}
                                />
                            </div>
                        </div>

                        <div className="card-actions">
                            <a
                                href={`/project/edit/${p.id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn-secondary flex-center gap-6"
                                title="Edit Project"
                            >
                                <Edit size={16} /> <span className="btn-label">Edit</span>
                            </a>
                            <button 
                                className="btn-reject"
                                onClick={() => handleProjectReview(p.id, 'reject')}
                                disabled={isProcessing === `project-${p.id}`}
                            >
                                <XCircle size={16} /> Request Revision
                            </button>
                            <button 
                                className="btn-approve"
                                onClick={() => handleProjectReview(p.id, 'approve')}
                                disabled={isProcessing === `project-${p.id}`}
                            >
                                <CheckCircle size={16} /> {isProcessing === `project-${p.id}` ? 'Processing...' : 'Approve Project'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    const renderCertificateCard = (c) => {
        return (
            <div className="review-card certificate-review-card" key={c.key} data-focus-key={c.key}>
                <div className="review-card-header">
                    <div className="card-badge badge-certificate">
                        <Award size={14} /> Certificate
                    </div>
                    <span className="card-time">
                        <Clock size={12} /> {formatSubmittedAt(c.submitted_at)}
                    </span>
                </div>

                <div className="card-main-content display-flex-row">
                    <a 
                        href={getApiUrl(`/api/achievements/view_certificate/${c.id}`)} 
                        target="_blank" 
                        rel="noopener noreferrer" 
                        className="cert-preview-thumbnail"
                        title="Click to view full certificate"
                    >
                        <CertificatePreview certId={c.id} />
                        <div className="preview-overlay">
                            <Eye size={20} />
                        </div>
                    </a>

                    <div className="cert-details">
                        <div className="student-profile">
                            <div className="avatar-placeholder">
                                <User size={18} />
                            </div>
                            <div>
                                <h4>{c.user?.nickname || c.user?.username || 'Student'}</h4>
                                <span className="student-handle">@{c.user?.username || 'username'}</span>
                            </div>
                        </div>

                        <div className="cert-achievement-info">
                            <span className="label">Earned Award</span>
                            <h4 className="achievement-name">{c.achievement?.name || 'Achievement Title'}</h4>
                        </div>

                        <div className="recommendation-badge-container" style={{ margin: '8px 0' }}>
                            {c.is_auto_recommended ? (
                                <div className="badge-recommended" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '4px 10px', backgroundColor: '#e6f4ea', color: '#137333', borderRadius: '16px', fontSize: '0.85rem', fontWeight: '500' }}>
                                    <CheckCircle size={14} /> System Recommends Approval
                                </div>
                            ) : (
                                <div className="badge-manual" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '4px 10px', backgroundColor: '#f3f4f6', color: '#4b5563', border: '1px solid #d1d5db', borderRadius: '16px', fontSize: '0.85rem', fontWeight: '500' }}>
                                    <AlertCircle size={14} /> Manual Review Needed
                                </div>
                            )}
                        </div>

                        {c.recommendation_reason && (
                            <div className="recommendation-reason" style={{ fontSize: '0.85rem', color: '#5f6368', marginBottom: '8px', fontStyle: 'italic', padding: '4px 8px', backgroundColor: '#f8f9fa', borderRadius: '4px', borderLeft: '3px solid #e5e7eb' }}>
                                {c.recommendation_reason}
                            </div>
                        )}

                        {safeUrl(c.url) && (
                            <a href={safeUrl(c.url)} target="_blank" rel="noopener noreferrer" className="original-cert-link">
                                <ExternalLink size={14} /> Original Certificate Link
                            </a>
                        )}

                        <div className="card-actions mt-auto">
                            <button
                                type="button"
                                className="btn-secondary flex-center gap-6"
                                title="Download PDF File"
                                onClick={() => handleCertificateDownload(`/api/achievements/download_certificate/${c.id}`, `certificate_${c.id}.pdf`)}
                            >
                                <Download size={16} /> PDF
                            </button>
                            <button
                                className="btn-reject"
                                onClick={() => handleCertificateReview(c.id, 'reject')}
                                disabled={isProcessing === `cert-${c.id}`}
                            >
                                <XCircle size={16} /> Reject
                            </button>
                            <button
                                className="btn-approve"
                                onClick={() => handleCertificateReview(c.id, 'approve')}
                                disabled={isProcessing === `cert-${c.id}`}
                            >
                                <CheckCircle size={16} /> {isProcessing === `cert-${c.id}` ? 'Approving...' : 'Approve'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    const renderUserCard = (u) => {
        const isSelected = selectedUsers.has(u.id);
        const toggleSelect = () => {
            const next = new Set(selectedUsers);
            if (next.has(u.id)) next.delete(u.id);
            else next.add(u.id);
            setSelectedUsers(next);
        };
        return (
            <div className={`review-card user-review-card ${isSelected ? 'selected' : ''}`} key={u.key} data-focus-key={u.key}>
                <div className="review-card-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <input type="checkbox" checked={isSelected} onChange={toggleSelect} aria-label={`Select account signup for @${u.username}`} style={{ width: '16px', height: '16px', cursor: 'pointer' }} />
                        <div className="card-badge badge-user">
                            <Users size={14} /> Account Signup
                        </div>
                    </div>
                    <span className="card-time">
                        <Clock size={12} /> Awaiting Review
                    </span>
                </div>

                <div className="card-main-content">
                    <div className="student-profile mb-md">
                        <div className="avatar-placeholder big-avatar">
                            <User size={24} />
                        </div>
                        <div>
                            <h4>{u.nickname || u.username}</h4>
                            <span className="student-handle">@{u.username}</span>
                        </div>
                    </div>

                    <div className="info-grid">
                        <div className="info-item">
                            <span className="info-label">Full Name / Nickname</span>
                            <span className="info-val">{u.nickname || 'Not Provided'}</span>
                        </div>
                        <div className="info-item">
                            <span className="info-label">Desired Username</span>
                            <span className="info-val">@{u.username}</span>
                        </div>
                    </div>

                    <div className="card-actions">
                        <button 
                            className="btn-reject"
                            onClick={() => handleUserApproval(u.id, 'reject')}
                            disabled={isProcessing === `user-${u.id}` || bulkRunning === 'bulk-user'}
                        >
                            <XCircle size={16} /> Reject & Delete
                        </button>
                        <button 
                            className="btn-approve"
                            onClick={() => handleUserApproval(u.id, 'approve')}
                            disabled={isProcessing === `user-${u.id}` || bulkRunning === 'bulk-user'}
                        >
                            <CheckCircle size={16} /> {isProcessing === `user-${u.id}` ? 'Approving...' : 'Approve Account'}
                        </button>
                    </div>
                </div>
            </div>
        );
    };

    const renderTradeCard = (t) => {
        const isSelected = selectedTrades.has(t.id);
        const toggleSelect = () => {
            const next = new Set(selectedTrades);
            if (next.has(t.id)) next.delete(t.id);
            else next.add(t.id);
            setSelectedTrades(next);
        };
        return (
            <div className={`review-card trade-review-card ${isSelected ? 'selected' : ''}`} key={t.key} data-focus-key={t.key}>
                <div className="review-card-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <input type="checkbox" checked={isSelected} onChange={toggleSelect} aria-label={`Select duck trade from @${t.username}`} style={{ width: '16px', height: '16px', cursor: 'pointer' }} />
                        <div className="card-badge badge-trade">
                            <ArrowLeftRight size={14} /> Duck Trade
                        </div>
                    </div>
                    <span className="card-time">
                        <Clock size={12} /> {new Date(t.timestamp).toLocaleString()}
                    </span>
                </div>

                <div className="card-main-content">
                    <div className="student-profile mb-md">
                        <div className="avatar-placeholder">
                            <User size={18} />
                        </div>
                        <div>
                            <h4>{t.nickname || t.username}</h4>
                            <span className="student-handle">@{t.username}</span>
                        </div>
                    </div>

                    <div className="trade-meta-row">
                        <div className="trade-meta-item">
                            <span className="info-label">Trade Request ID</span>
                            <span className="info-val monospace"><Hash size={12} /> {t.id}</span>
                        </div>
                        <div className="trade-meta-item">
                            <span className="info-label">Ducks Debited</span>
                            <span className="info-val monospace">{t.digital_ducks}</span>
                        </div>
                    </div>

                    <div className="trade-binary-details">
                        <div className="binary-column">
                            <span className="binary-header">Bit Representation</span>
                            <span className="binary-val">{formatBits(t.bit_ducks)} bits</span>
                            <span className="binary-dec">({calculateDecimal(t.bit_ducks)} in decimal)</span>
                        </div>

                        {hasBytes(t.byte_ducks) && (
                            <div className="binary-column">
                                <span className="binary-header">Byte Representation</span>
                                <span className="binary-val">{formatBits(t.byte_ducks)} bytes</span>
                                <span className="binary-dec">({calculateDecimal(t.byte_ducks)} in decimal)</span>
                            </div>
                        )}
                    </div>

                    <div className="card-actions">
                        <button 
                            className="btn-reject"
                            onClick={() => handleTradeApproval(t.id, 'reject')}
                            disabled={isProcessing === `trade-${t.id}` || bulkRunning === 'bulk-trade'}
                        >
                            <XCircle size={16} /> Reject Trade
                        </button>
                        <button 
                            className="btn-approve"
                            onClick={() => handleTradeApproval(t.id, 'approve')}
                            disabled={isProcessing === `trade-${t.id}` || bulkRunning === 'bulk-trade'}
                        >
                            <CheckCircle size={16} /> {isProcessing === `trade-${t.id}` ? 'Processing...' : 'Approve Trade'}
                        </button>
                    </div>
                </div>
            </div>
        );
    };


    const renderCourseCard = (c) => {
        return (
            <div className="review-card course-review-card" key={c.key} data-focus-key={c.key}>
                <div className="review-card-header">
                    <div className="card-badge badge-course">
                        <CalendarCheck size={14} /> Course Request
                    </div>
                    <span className="card-time">
                        <Clock size={12} /> {formatSubmittedAt(c.created_at)}
                    </span>
                </div>

                <div className="card-main-content">
                    <div className="student-profile mb-md">
                        <div className="avatar-placeholder">
                            <User size={18} />
                        </div>
                        <div>
                            <h4>{c.student_username || `Student #${c.student_id}`}</h4>
                            <span className="student-handle">Awaiting Enrollment Setup</span>
                        </div>
                    </div>

                    <div className="course-request-info">
                        <div className="info-row">
                            <span className="info-label">Requested Course ID</span>
                            <span className="info-value">{c.requested_course_id || 'Not provided'}</span>
                        </div>
                        <div className="info-row">
                            <span className="info-label">Instance ID</span>
                            <span className="info-value">{c.course_instance_id}</span>
                        </div>
                        <div className="info-row">
                            <span className="info-label">CodeCombat / Ozaria URL</span>
                            {safeUrl(c.url) ? (
                                <a href={safeUrl(c.url)} target="_blank" rel="noopener noreferrer" className="url-link flex-center gap-6">
                                    View URL <ExternalLink size={12} />
                                </a>
                            ) : (
                                <span className="info-value">{c.url}</span>
                            )}
                        </div>
                    </div>

                    <div className="course-approval-selectors">
                        <div className="selector-field">
                            <label className="field-label" htmlFor={`classroom-select-${c.id}`}>Assign to Classroom</label>
                            <select 
                                id={`classroom-select-${c.id}`}
                                value={selectedClassrooms[c.id] || ''}
                                onChange={(e) => setSelectedClassrooms(prev => ({ ...prev, [c.id]: e.target.value }))}
                            >
                                {classrooms.map(room => (
                                    <option key={room.id} value={room.id}>{room.name}</option>
                                ))}
                            </select>
                        </div>

                        <div className="selector-field">
                            <label className="field-label" htmlFor={`course-select-${c.id}`}>Assign Course Template</label>
                            <select 
                                id={`course-select-${c.id}`}
                                value={selectedCourses[c.id] || ''}
                                onChange={(e) => setSelectedCourses(prev => ({ ...prev, [c.id]: e.target.value }))}
                            >
                                {courses.map(crs => (
                                    <option key={crs.id} value={crs.id}>{crs.name}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="card-actions">
                        <button 
                            className="btn-reject"
                            onClick={() => handleCourseApproval(c.id, 'reject')}
                            disabled={isProcessing === `course-${c.id}`}
                        >
                            <XCircle size={16} /> Reject Request
                        </button>
                        <button 
                            className="btn-approve"
                            onClick={() => handleCourseApproval(c.id, 'approve')}
                            disabled={isProcessing === `course-${c.id}`}
                        >
                            <CheckCircle size={16} /> {isProcessing === `course-${c.id}` ? 'Processing...' : 'Approve & Map'}
                        </button>
                    </div>
                </div>
            </div>
        );
    };

    const renderParentMessageCard = (m) => {
        return (
            <div className="review-card parent-message-review-card" key={m.key} data-focus-key={m.key} data-testid={`parent-message-${m.id}`}>
                <div className="review-card-header">
                    <div className="card-badge badge-parent-message">
                        <MessageSquare size={14} /> Parent Message
                    </div>
                    <span className="card-time">
                        <Clock size={12} /> {m.created_at ? new Date(m.created_at).toLocaleString() : 'Recent'}
                    </span>
                </div>

                <div className="card-main-content">
                    <div className="parent-message-sender-row">
                        <div className="student-profile">
                            <div className="avatar-placeholder parent-avatar">
                                <User size={18} />
                            </div>
                            <div>
                                <h4>{m.parent_name || 'Parent'}</h4>
                                <span className="student-handle">
                                    {m.parent_username ? `@${m.parent_username}` : ''}
                                    {m.parent_email ? ` • ${m.parent_email}` : ''}
                                </span>
                            </div>
                        </div>

                        {m.student_names && m.student_names.length > 0 && (
                            <div className="parent-student-tags">
                                {m.student_names.map((name, idx) => (
                                    <span key={idx} className="student-tag-badge" title={`Child: ${name}`}>
                                        Child: <strong>{name}</strong>
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="parent-message-body-container">
                        {m.subject && (
                            <h3 className="parent-message-subject">{m.subject}</h3>
                        )}
                        <p className="parent-message-text">{m.body}</p>
                    </div>

                    <div className="card-actions" style={{ justifyContent: 'flex-end', marginTop: '1rem' }}>
                        <button 
                            className="btn-approve"
                            onClick={() => handleResolveParentMessage(m.id)}
                            disabled={isProcessing === `message-${m.id}`}
                        >
                            <CheckCircle size={16} /> {isProcessing === `message-${m.id}` ? 'Resolving...' : 'Mark as Resolved'}
                        </button>
                    </div>
                </div>
            </div>
        );
    };

    const renderCard = (item) => {
        switch (item.type) {
            case 'message':
            case 'parent_message': return renderParentMessageCard(item);
            case 'project': return renderProjectCard(item);
            case 'certificate': return renderCertificateCard(item);
            case 'user': return renderUserCard(item);
            case 'trade': return renderTradeCard(item);
            case 'course': return renderCourseCard(item);
            default: return null;
        }
    };

    if (isLoading) {
        return (
            <div className="to-review-page container-fluid">
                <AdminPageHeader title="To Review" />
                <div className="review-dashboard-layout">
                    <div className="review-tabs-pane">
                        {[1, 2, 3, 4, 5].map(i => (
                            <div key={i} className="tab-skeleton-wrapper" style={{ marginBottom: '0.75rem' }}>
                                <Skeleton height="45px" width="100%" borderRadius="8px" />
                            </div>
                        ))}
                    </div>
                    <div className="review-content-pane">
                        {[1, 2].map(i => (
                            <div key={i} className="review-card card-skeleton-wrapper" style={{ padding: '1.5rem', marginBottom: '1.5rem', background: '#fff', borderRadius: '16px', border: '1px solid var(--border-subtle)' }}>
                                <Skeleton height="20px" width="120px" className="mb-md" />
                                <div className="d-flex align-center gap-12 mb-md">
                                    <Skeleton height="36px" width="36px" borderRadius="50%" />
                                    <div>
                                        <Skeleton height="16px" width="150px" className="mb-4px" />
                                        <Skeleton height="12px" width="80px" />
                                    </div>
                                </div>
                                <Skeleton height="40px" width="100%" className="mb-md" />
                                <Skeleton height="36px" width="200px" />
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="to-review-page container-fluid">
            <AdminPageHeader title="To Review" />

            <div className="review-dashboard-layout">
                {/* Left Tabs */}
                <div className="review-tabs-pane" ref={queueTabsRef}>
                    {tabs.map(tab => {
                        const Icon = tab.icon;
                        const active = activeTab === tab.id;
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                aria-pressed={active}
                                className={`review-tab-item ${active ? 'active' : ''}`}
                                onClick={() => setActiveTab(tab.id)}
                            >
                                <span className="tab-label-group">
                                    <Icon size={18} />
                                    <span>{tab.label}</span>
                                </span>
                                {tab.count > 0 && (
                                    <span className={`tab-badge-count ${active ? 'active' : ''}`}>
                                        {tab.count}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>

                {/* Right Items feed */}
                <div className="review-content-pane" ref={feedRef}>
                    {activeTab === 'certificates' && displayItems.length > 0 && (
                        <div className="bulk-actions-bar" style={{ display: 'flex', gap: '12px', marginBottom: '16px', justifyContent: 'flex-end' }}>
                            <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => handleCertificateDownload('/api/achievements/admin/certificates/download_all', 'all_pending_certificates.zip')}
                            >
                                <Download size={16} /> Download All
                            </button>
                            <button 
                                className="btn-approve"
                                onClick={handleApproveAllCertificates}
                                disabled={isProcessing === 'cert-all'}
                                style={{ flexGrow: 0 }}
                            >
                                <CheckCircle size={16} /> {isProcessing === 'cert-all' ? 'Approving All...' : 'Approve All Certificates'}
                            </button>
                        </div>
                    )}
                    
                    {activeTab === 'users' && displayItems.length > 0 && (
                        <div className="bulk-actions-bar" style={{ display: 'flex', gap: '12px', marginBottom: '16px', alignItems: 'center', justifyContent: 'space-between', background: '#fff', padding: '12px 16px', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0, cursor: 'pointer' }}>
                                <input 
                                    type="checkbox" 
                                    checked={selectedUserIds.length === pendingUsers.length && pendingUsers.length > 0}
                                    onChange={(e) => {
                                        if (e.target.checked) setSelectedUsers(new Set(pendingUsers.map(u => u.id)));
                                        else setSelectedUsers(new Set());
                                    }}
                                    style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                                />
                                <span style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-main)' }}>Select All ({selectedUserIds.length})</span>
                            </label>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                <button className="btn-reject" onClick={() => handleBulkUserApproval('reject')} disabled={selectedUserIds.length === 0 || bulkRunning !== null}>
                                    <XCircle size={16} /> Reject Selected
                                </button>
                                <button className="btn-approve" onClick={() => handleBulkUserApproval('approve')} disabled={selectedUserIds.length === 0 || bulkRunning !== null}>
                                    <CheckCircle size={16} /> Approve Selected
                                </button>
                            </div>
                        </div>
                    )}

                    {activeTab === 'trades' && displayItems.length > 0 && (
                        <div className="bulk-actions-bar" style={{ display: 'flex', gap: '12px', marginBottom: '16px', alignItems: 'center', justifyContent: 'space-between', background: '#fff', padding: '12px 16px', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0, cursor: 'pointer' }}>
                                <input 
                                    type="checkbox" 
                                    checked={selectedTradeIds.length === trades.length && trades.length > 0}
                                    onChange={(e) => {
                                        if (e.target.checked) setSelectedTrades(new Set(trades.map(t => t.id)));
                                        else setSelectedTrades(new Set());
                                    }}
                                    style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                                />
                                <span style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-main)' }}>Select All ({selectedTradeIds.length})</span>
                            </label>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                <button className="btn-reject" onClick={() => handleBulkTradeApproval('reject')} disabled={selectedTradeIds.length === 0 || bulkRunning !== null}>
                                    <XCircle size={16} /> Reject Selected
                                </button>
                                <button className="btn-approve" onClick={() => handleBulkTradeApproval('approve')} disabled={selectedTradeIds.length === 0 || bulkRunning !== null}>
                                    <CheckCircle size={16} /> Approve Selected
                                </button>
                            </div>
                        </div>
                    )}


                    {displayItems.length > 0 ? (
                        <div className="cards-feed-wrapper">
                            {displayItems.map(item => renderCard(item))}
                        </div>
                    ) : hasOlderMessages ? null : (
                        failedHere.length > 0 ? (
                            <div className="inbox-empty-state">
                                <div className="empty-icon-wrap">
                                    <Inbox size={48} />
                                </div>
                                <h3>Failed to load</h3>
                                <p><strong>{failedHere.map(f => SECTION_LABELS[f]).join(', ')}</strong></p>
                                <button type="button" className="btn-secondary" onClick={fetchAllData}>Retry</button>
                            </div>
                        ) : (
                            <div className="inbox-empty-state">
                                <div className="empty-icon-wrap">
                                    <Inbox size={48} />
                                </div>
                                <h3>All Caught Up!</h3>
                                <p>No items pending review for <strong>{tabs.find(t => t.id === activeTab)?.label}</strong>.</p>
                            </div>
                        )
                    )}

                    {hasOlderMessages && (
                        <div className="review-older-messages">
                            <span>Messages: {parentMessages.length} of {parentMessages.length + olderMessages}</span>
                            <button type="button" className="btn-secondary" onClick={loadOlderMessages} disabled={isProcessing === 'older-messages'}>
                                Load more
                            </button>
                        </div>
                    )}
                </div>
            </div>

            <Modal isOpen={rejectingCertId !== null} onClose={() => setRejectingCertId(null)} title="Reject Certificate">
                <form className="admin-form" onSubmit={(e) => { e.preventDefault(); submitCertificateRejection(); }}>
                    <div className="form-group">
                        <label htmlFor="cert-reject-reason">Reason (optional)</label>
                        <textarea
                            id="cert-reject-reason"
                            rows={3}
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Why is this certificate being rejected?"
                        />
                        <small>The student sees this note in their activity feed.</small>
                    </div>
                    <div style={{ display: 'flex', gap: '12px', alignItems: 'stretch' }}>
                        <button type="button" className="btn-secondary" style={{ marginTop: '1rem' }} onClick={() => setRejectingCertId(null)}>Cancel</button>
                        <button type="submit" className="btn-danger" style={{ flex: 1 }}>Reject Certificate</button>
                    </div>
                </form>
            </Modal>
        </div>
    );
};

export default ToReview;
