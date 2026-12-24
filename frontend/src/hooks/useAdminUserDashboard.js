import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import client from '../api/client';
import toast from 'react-hot-toast';
import { showConfirm } from '../utils/confirm';
import { getErrorMessage } from '../utils/apiError';
import { useAdminUserActions } from './useAdminUserActions';

// usersPath is the list the page came from, so leaving it returns to the same tab, and usersOptions
// carries that list's search, filters, sort and page.
export const useAdminUserDashboard = (userId, usersPath = '/admin/users', usersOptions) => {
    const navigate = useNavigate();
    const goToUsers = () => (usersOptions ? navigate(usersPath, usersOptions) : navigate(usersPath));
    const [user, setUser] = useState(null);
    const [isLoading, setIsLoading] = useState(true);
    const [formLoading, setFormLoading] = useState(false);
    const [parentChildren, setParentChildren] = useState([]);
    const [connectionCode, setConnectionCode] = useState(null);
    const [allUsers, setAllUsers] = useState([]);
    const [allUsersFailed, setAllUsersFailed] = useState(false);

    // Inline forms/views state
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
    const [childSearchQuery, setChildSearchQuery] = useState('');
    const [studentParents, setStudentParents] = useState([]);
    const [parentSearchQuery, setParentSearchQuery] = useState('');

    // Assign project state
    const [templates, setTemplates] = useState({});
    const [selectedTemplateName, setSelectedTemplateName] = useState('');
    const [templatesSaving, setTemplatesSaving] = useState(false);
    const assignInFlightRef = useRef(false);

    const [passChapterLoading, setPassChapterLoading] = useState(false);
    const [selectedChapterId, setSelectedChapterId] = useState('');
    const [passPreview, setPassPreview] = useState(null);

    const loadUser = async () => {
        const res = await client.get(`/api/admin/user/${userId}`);
        const fetchedUser = res.data.user;
        setUser(fetchedUser);
        return fetchedUser;
    };

    // First load of the page: shows the skeleton and leaves for the list when the user cannot be read.
    const fetchUser = async () => {
        setIsLoading(true);
        try {
            return await loadUser();
        } catch {
            toast.error('Failed to load user details.');
            goToUsers();
            return null;
        } finally {
            setIsLoading(false);
        }
    };

    // Reload after an action: the page stays mounted and a failure does not undo the action's result.
    const refreshUser = async () => {
        try {
            return await loadUser();
        } catch {
            toast.error('Failed to refresh user details.');
            return null;
        }
    };

    const fetchAllUsers = async () => {
        try {
            const res = await client.get(`/api/admin/users?per_page=1000`);
            setAllUsers(res.data.users || []);
            setAllUsersFailed(false);
        } catch (err) {
            console.error("Failed to fetch all users for parent dropdown", err);
            setAllUsersFailed(true);
            toast.error('Failed to load accounts.');
        }
    };

    const fetchTemplates = async () => {
        try {
            const response = await client.get('/api/project-templates');
            if (response.data?.data?.templates) {
                setTemplates(response.data.data.templates);
            }
        } catch {
            toast.error('Failed to load project templates.');
        }
    };

    const handlePassChapterPreview = async (e) => {
        e.preventDefault();
        setPassChapterLoading(true);
        try {
            const res = await client.post(`/api/admin/user/${userId}/pass_chapter_preview`, { course_id: selectedChapterId });
            if (res.data.status === 'success') {
                setPassPreview(res.data.data.preview);
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to preview chapter pass'));
        } finally {
            setPassChapterLoading(false);
        }
    };

    const handlePassChapterConfirm = async () => {
        const choice = await showConfirm("Pass this chapter? The student gets full credit for its levels, all achievements and certificates. Award the ducks for those levels?", { title: 'Pass Chapter', confirmText: 'Pass & award ducks', altText: 'Pass, no ducks', destructive: false });
        if (!choice) {
            return;
        }
        setPassChapterLoading(true);
        try {
            const res = await client.post(`/api/admin/user/${userId}/pass_chapter`, { course_id: selectedChapterId, award_ducks: choice === true });
            if (res.data.status === 'success') {
                
                setPassPreview(null);
                setSelectedChapterId('');
                refreshUser();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to pass chapter'));
        } finally {
            setPassChapterLoading(false);
        }
    };

    const { adjustDucks, adjustPackets, resetPassword, removeUser } = useAdminUserActions({ setFormLoading });

    const handleAdjustDucks = async (e, onDone) => {
        e.preventDefault();
        const form = e.target;
        await adjustDucks(new FormData(form), () => {
            form.reset();
            onDone?.();
            refreshUser();
        });
    };

    const handleAdjustPackets = async (e) => {
        e.preventDefault();
        const form = e.target;
        await adjustPackets(new FormData(form), () => {
            form.reset();
            refreshUser();
        });
    };


    const handleResetPassword = async (e) => {
        e.preventDefault();
        const form = e.target;
        await resetPassword({ ...Object.fromEntries(new FormData(form)), username: user.username }, () => form.reset());
    };

    const handleRemoveUser = async () => {
        await removeUser(user.username, goToUsers);
    };

    const handleApproveUser = async () => {
        setFormLoading(true);
        try {
            const response = await client.post(`/api/admin/approve_user/${user.id}`);
            if (response.data.status === 'success') {
                
                refreshUser();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to approve user.'));
        } finally {
            setFormLoading(false);
        }
    };

    const handleRejectUser = async () => {
        if (!await showConfirm('Are you sure you want to reject and delete this user?', { title: 'Reject User', confirmText: 'Reject & Delete', destructive: true })) return;
        setFormLoading(true);
        try {
            const response = await client.post(`/api/admin/reject_user/${user.id}`);
            if (response.data.status === 'success') {
                
                goToUsers();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to reject user.'));
        } finally {
            setFormLoading(false);
        }
    };

    const fetchParentChildren = async () => {
        try {
            const response = await client.get(`/api/admin/parents/${user.id}/children`);
            if (response.data.success) {
                setParentChildren(response.data.children);
            }
        } catch {
            toast.error('Failed to fetch parent children');
        }
    };

    const handleToggleChildLink = async (childId, isLinked) => {
        setFormLoading(true);
        try {
            const endpoint = isLinked ? 'unlink' : 'link';
            const response = await client.post(`/api/admin/parents/${user.id}/${endpoint}/${childId}`);
            if (response.data.success) {
                
                fetchParentChildren();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, `Failed to ${isLinked ? 'unlink' : 'link'} child`));
        } finally {
            setFormLoading(false);
        }
    };

    const fetchStudentParents = async () => {
        try {
            const response = await client.get(`/api/admin/students/${userId}/parents`);
            if (response.data.success) {
                setStudentParents(response.data.parents || []);
            }
        } catch {
            toast.error('Failed to fetch student parents');
        }
    };

    const handleToggleParentLink = async (parentId, isLinked) => {
        setFormLoading(true);
        try {
            const endpoint = isLinked ? 'unlink' : 'link';
            const response = await client.post(`/api/admin/parents/${parentId}/${endpoint}/${user.id}`);
            if (response.data.success) {
                
                fetchStudentParents();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, `Failed to ${isLinked ? 'unlink' : 'link'} parent`));
        } finally {
            setFormLoading(false);
        }
    };

    const handleAssignProjectSubmit = async (e) => {
        e.preventDefault();
        if (!selectedTemplateName) {
            toast.error('Please select a project template.');
            return;
        }

        if (assignInFlightRef.current) return;
        assignInFlightRef.current = true;
        setTemplatesSaving(true);
        const template = templates[selectedTemplateName];
        const formData = new FormData();
        formData.append('name', selectedTemplateName);
        formData.append('description', template?.description || '');
        formData.append('student_id', user.id);

        try {
            const response = await client.post('/user/project/new', formData);
            if (response.data.status === 'success') {
                
                setSelectedTemplateName('');
                refreshUser();
            }
        } catch (error) {
            console.error('Assign error:', error);
            toast.error(getErrorMessage(error, 'Failed to assign project.'));
        } finally {
            assignInFlightRef.current = false;
            setTemplatesSaving(false);
        }
    };

    const fetchConnectionCode = async () => {
        try {
            const response = await client.get(`/api/admin/user/${user.id}/connection_card`);
            if (response.data.status === 'success') {
                setConnectionCode(response.data.data.connection_code);
            }
        } catch (error) {
            console.error('Failed to fetch connection code', error);
        }
    };

    useEffect(() => {
        fetchUser();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId]);

    useEffect(() => {
        if (user) {
            if (user.role === 'parent') {
                fetchAllUsers();
                fetchParentChildren();
            } else if (user.role === 'student') {
                fetchAllUsers();
                fetchTemplates();
                fetchConnectionCode();
                fetchStudentParents();
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id]);

    // Resolves to the saved user, or null when the save failed.
    const handleUpdateUser = async (updatedFields) => {
        setFormLoading(true);
        try {
            const res = await client.put(`/api/admin/user/${userId}`, updatedFields);
            const responseData = res.data?.data || res.data;
            if (responseData.user || responseData.message) {
                toast.success('Saved');
                if (responseData.user) {
                    setUser(responseData.user);
                    return responseData.user;
                }
                return await refreshUser();
            }
            toast.error(responseData.error || 'Failed to update user profile');
            return null;
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to update user profile.'));
            return null;
        } finally {
            setFormLoading(false);
        }
    };

    // Granting is one click. Revoking a perk the student paid for asks about the packets first.
    const handleTogglePerk = async (field, label) => {
        if (!user[field]) {
            await handleUpdateUser({ [field]: true });
            return;
        }
        const price = user.perk_refunds?.[field];
        if (price == null) {
            await handleUpdateUser({ [field]: false });
            return;
        }
        const amount = Number(price.toFixed(4));
        const choice = await showConfirm(`Revoke ${label}? It was bought in the shop. Refund ${amount} packets?`, { title: 'Revoke Perk', confirmText: 'Revoke & refund', altText: 'Revoke, no refund', destructive: true });
        if (!choice) return;
        await handleUpdateUser({ [field]: false, refund_packets: choice === true });
    };

    const handleGenerateManualCertificate = async (courseId = 'cs-1') => {
        setFormLoading(true);
        try {
            const response = await client.post(`/api/admin/user/${userId}/generate_certificate`, { course_id: courseId }, { responseType: 'blob' });
            
            const blob = new Blob([response.data], { type: 'application/pdf' });
            const url = window.URL.createObjectURL(blob);
            
            const link = document.createElement('a');
            link.href = url;
            link.download = `${user.nickname || user.username}_${courseId}_Certificate.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.URL.revokeObjectURL(url);
            
            toast.success("Certificate generated successfully!");
        } catch (error) {
            console.error(error);
            toast.error(getErrorMessage(error, 'Failed to generate certificate.'));
        } finally {
            setFormLoading(false);
        }
    };


    return {
        user, isLoading, formLoading, parentChildren, connectionCode, allUsers, allUsersFailed,
        showNewPassword, setShowNewPassword, showConfirmPassword, setShowConfirmPassword,
        childSearchQuery, setChildSearchQuery, studentParents, parentSearchQuery, setParentSearchQuery,
        templates, selectedTemplateName, setSelectedTemplateName, templatesSaving,
        passChapterLoading, selectedChapterId, setSelectedChapterId, passPreview, setPassPreview,
        fetchUser, handlePassChapterPreview, handlePassChapterConfirm, handleAdjustDucks,
        handleAdjustPackets, handleResetPassword, handleRemoveUser,
        handleApproveUser, handleRejectUser, handleToggleChildLink, handleToggleParentLink,
        handleAssignProjectSubmit, handleUpdateUser, handleTogglePerk, handleGenerateManualCertificate
    };
};

