import React, { useState, useEffect, useRef } from 'react';
import client from '../../api/client';
import toast from 'react-hot-toast';
import { toastAchievements } from '../../utils/achievementToast';
import useAuthStore from '../../store/useAuthStore';
import UserSearchInput from './UserSearchInput';
import Modal from './Modal';
import useMediaQuery from '../../hooks/useMediaQuery';
import confetti from 'canvas-confetti';
import { Users } from 'lucide-react';
import { getErrorMessage } from '../../utils/apiError';
import './SubmitProgressModal.css';

// Check if the URL is a certificate URL
const CERT_URL_PATTERN = /^https:\/\/(?:www\.)?(?:codecombat|ozaria)\.com\/certificates\/[\w\d]+\?.*course=[\w\d-]+.*$/;

const SubmitProgressModal = ({ isOpen, onClose, onUrlChange }) => {
    const { refreshUser } = useAuthStore();
    const popoverRef = useRef(null);
    const isPhone = useMediaQuery('(max-width: 800px)');
    
    const [url, setUrl] = useState('');
    const [helpers, setHelpers] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [showHelperModal, setShowHelperModal] = useState(false);

    // Certificate support
    const [isCertificate, setIsCertificate] = useState(false);
    const [uploadProgress, setUploadProgress] = useState(0);
    const [file, setFile] = useState(null);

    useEffect(() => {
        if (CERT_URL_PATTERN.test(url.trim())) {
            setIsCertificate(true);
        } else {
            setIsCertificate(false);
            setUploadProgress(0);
            setFile(null);
        }
        if (onUrlChange) {
            onUrlChange(url);
        }
    }, [url, onUrlChange]);

    const resetForm = () => {
        setUrl('');
        setHelpers('');
        setFile(null);
    };

    // Handle Escape key and outside clicks
    useEffect(() => {
        const handleKeyDown = (e) => {
            // The helper modal handles its own Escape key; don't also close the outer popover
            if (showHelperModal) return;
            if (e.key !== 'Escape') return;
            // The focused field goes away with the popover: hand focus back to the button that opened it.
            // Not if the user has already moved somewhere else on the page.
            const active = document.activeElement;
            const wasInside = !active || active === document.body || popoverRef.current?.contains(active);
            onClose();
            if (wasInside) document.getElementById('claim-ducks-btn')?.focus();
        };
        const handleClickOutside = (e) => {
            // Helper modal renders via portal outside popoverRef; ignore clicks while it's open
            // so they don't get misread as "clicked outside the popover"
            if (showHelperModal) return;
            if (popoverRef.current && !popoverRef.current.contains(e.target)) {
                if (e.target.closest('#claim-ducks-btn')) return;
                // Check if they didn't click inside a toast or something similar before closing
                // The main thing is they clicked outside the popover
                onClose();
            }
        };

        if (isOpen) {
            document.addEventListener('keydown', handleKeyDown);
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isOpen, onClose, showHelperModal]);


    const handleSubmit = async (e) => {
        e.preventDefault();
        
        setIsSubmitting(true);
        try {
            if (isCertificate) {
                const formData = new FormData();
                formData.append('certificate_url', url);
                if (file) {
                    formData.append('certificate_file', file);
                }

                setUploadProgress(0);
                const response = await client.post('/api/achievements/submit_certificate', formData, {
                    headers: { 'X-Requested-With': 'XMLHttpRequest' },
                    onUploadProgress: (progressEvent) => {
                        if (!progressEvent.total) return;
                        const percentCompleted = Math.round((progressEvent.loaded * 100) / progressEvent.total);
                        setUploadProgress(percentCompleted);
                    }
                });

                if (response.data.success) {
                    confetti({
                        particleCount: 200,
                        spread: 100,
                        origin: { y: 0.6 },
                        disableForReducedMotion: true,
                        zIndex: 9999
                    });
                    resetForm();
                    setUploadProgress(0);
                    if (onClose) onClose();
                } else {
                    toast.error(getErrorMessage({ response }, 'Submission failed.'));
                }
            } else {
                const response = await client.post('/challenge/submit', {
                    url,
                    helpers
                }, {
                    headers: { 'X-Requested-With': 'XMLHttpRequest' }
                });

                if (response.data.success) {
                    const duckReward = response.data.duck_reward || 10;
                    const pCount = Math.min(50 + (duckReward * 10), 500);

                    confetti({
                        particleCount: pCount,
                        spread: Math.min(70 + (duckReward * 2), 160),
                        origin: { y: 0.6 },
                        disableForReducedMotion: true,
                        zIndex: 9999
                    });

                    resetForm();
                    refreshUser();

                    toastAchievements(response.data.new_awards);

                    if (onClose) onClose();
                } else {
                    toast.error(getErrorMessage({ response }, 'Submission failed.'));
                    setUrl('');
                }
            }
        } catch (error) {
            console.error('Submission error:', error);
            const data = error.response?.data;
            if (data?.course_instance_not_found) {
                // The backend automatically creates the request and sets an appropriate message.
                toast.success(data.message || "This course wasn't connected yet, but we've automatically requested your teacher to add it!");
                resetForm();
                if (onClose) onClose();
            } else {
                toast.error(getErrorMessage(error, 'An error occurred during submission.'));
                // A certificate the server turned away (bad link, no matching course, wrong
                // file type) keeps the form filled in so only that part needs fixing. A challenge
                // link is cleared only when the server rejected it: a dropped connection or a
                // 5xx says nothing about the link, so it stays to be sent again.
                const status = error.response?.status;
                const rejectedByServer = status >= 400 && status < 500;
                if (!isCertificate && rejectedByServer) setUrl('');
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    if (!isOpen) return null;

    return (
        <>
            <div 
                ref={popoverRef}
                className="submit-challenge-popover" 
                style={{ 
                    position: 'fixed', 
                    bottom: '10rem',
                    right: '2rem', 
                    zIndex: 1000,
                    width: '350px',
                    animation: 'slideUp 0.2s ease-out'
                }}
            >
                {/* Floating Helper Icon */}
                <button
                    type="button"
                    className="submit-helper-btn"
                    onClick={() => setShowHelperModal(!showHelperModal)}
                    style={{
                        position: 'absolute',
                        top: '-40px',
                        right: '0',
                        background: 'var(--surface-primary)',
                        border: '1px solid var(--border-subtle)',
                        boxShadow: 'var(--shadow-sm)',
                        borderRadius: helpers ? '999px' : '50%',
                        minWidth: '32px',
                        height: '32px',
                        cursor: 'pointer',
                        color: helpers ? 'var(--primary-color)' : 'var(--text-muted)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        padding: helpers ? '0 10px' : 0,
                        zIndex: 1002
                    }}
                    title={helpers ? `Helper: ${helpers}` : "Tag a helper"}
                    aria-label={helpers ? `Helper: ${helpers}` : "Tag a helper"}
                >
                    <Users size={16} />
                    {helpers && <span className="submit-helper-name">{helpers}</span>}
                </button>

                <Modal
                    isOpen={showHelperModal}
                    onClose={() => setShowHelperModal(false)}
                    title="Who helped you?"
                >
                    <p className="helper-intro" style={{ marginBottom: '1rem', color: 'var(--text-secondary)' }}>
                        Search by username or nickname to tag a classmate who helped you.
                    </p>
                    <UserSearchInput
                        id="helpers"
                        value={helpers}
                        onChange={setHelpers}
                        onSelect={(u) => { setHelpers(u.username); setShowHelperModal(false); }}
                        placeholder={isPhone ? 'Search by username' : 'Search by username or nickname...'}
                        className="submit-progress-control"
                        showIcon={true}
                    />
                    {helpers && (
                        <div style={{ marginTop: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                            <span>Helper: <strong>{helpers}</strong></span>
                            <button type="button" onClick={() => setHelpers('')} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '0.85rem' }}>Clear</button>
                        </div>
                    )}
                </Modal>

                <div className="form-card form-card-compact" style={{ maxWidth: '100%', margin: '0', border: 'none', boxShadow: 'none', padding: '0' }}>
                    <form onSubmit={handleSubmit} className="challenge-form">
                        <div className="challenge-form-main">
                            <div className="form-group primary-input">
                                <div className="input-with-icon">
                                    <input 
                                        type="url" 
                                        id="url"
                                        aria-label="Link"
                                        value={url}
                                        onChange={(e) => setUrl(e.target.value)}
                                        placeholder="Paste link here..." 
                                        required 
                                        autoComplete="off"
                                        className="submit-progress-control main-url-input"
                                        style={{ fontSize: '1.1rem', padding: '1rem', borderRadius: 'var(--radius-md)' }}
                                    />
                                </div>
                            </div>

                            {/* Removed optional section */}

                            {isCertificate && (
                                <div className="form-group primary-input" style={{ marginTop: '1rem' }}>
                                    <div className="input-with-icon">
                                        <input 
                                            type="file" 
                                            id="certificate-file"
                                            aria-label="Certificate PDF"
                                            aria-describedby="certificate-file-note"
                                            accept=".pdf"
                                            required
                                            onChange={(e) => setFile(e.target.files[0])}
                                            className="submit-progress-control"
                                            style={{ fontSize: '1rem', padding: '0.75rem', borderRadius: 'var(--radius-md)' }}
                                        />
                                    </div>
                                    <span id="certificate-file-note" className="submit-cert-note" style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.25rem', display: 'block' }}>
                                        Please upload the certificate PDF
                                    </span>
                                </div>
                            )}

                            {isCertificate && isSubmitting && uploadProgress > 0 && (
                                <div className="progress-container mt-md">
                                    <div className="progress-bar-wrapper">
                                        <div 
                                            className="progress-bar-fill" 
                                            style={{ width: `${uploadProgress}%`, background: 'var(--primary-color)' }}
                                        ></div>
                                    </div>
                                    <span className="progress-text" style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{uploadProgress}% Uploaded</span>
                                </div>
                            )}

                            {isSubmitting && (
                                <div style={{ textAlign: 'center', marginTop: '1rem', color: 'var(--text-secondary)' }}>
                                    <svg className="spinner" viewBox="0 0 50 50" style={{ width: '20px', height: '20px', verticalAlign: 'middle', marginRight: '8px' }}>
                                        <circle className="path" cx="25" cy="25" r="20" fill="none" strokeWidth="5"></circle>
                                    </svg>
                                    {isCertificate ? 'Uploading...' : 'Submitting...'}
                                </div>
                            )}

                            <button id="claim-ducks-submit-btn" type="submit" style={{ display: 'none' }} disabled={isSubmitting}>Submit</button>
                        </div>
                    </form>
                </div>
                
            </div>
            


        </>
    );
};

export default SubmitProgressModal;
