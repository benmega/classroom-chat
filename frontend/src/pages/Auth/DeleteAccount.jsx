import React, { useState } from 'react';
import { Lock, User } from 'lucide-react';
import toast from 'react-hot-toast';
import client from '../../api/client';
import useAuthStore from '../../store/useAuthStore';
import { getErrorMessage } from '../../utils/apiError';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import './Auth.css';

const DeleteAccount = () => {
    useDocumentTitle('Delete account');
    const isServerOffline = useAuthStore((state) => state.isServerOffline);
    const [login, setLogin] = useState('');
    const [password, setPassword] = useState('');
    const [isDeleting, setIsDeleting] = useState(false);
    const [isDeleted, setIsDeleted] = useState(false);
    // Unknown until a try; until then the session check on load says whether the server is up
    const [isUnanswered, setIsUnanswered] = useState(null);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setIsDeleting(true);
        try {
            await client.post('/api/parents/account/delete', { login, password });
            setIsDeleted(true);
        } catch (error) {
            const reason = getErrorMessage(error, null);
            // A proxy answers for a sleeping server with a page of its own, which has no reason in it
            const unanswered = !error.response || (!reason && [502, 503, 504].includes(error.response.status));
            setIsUnanswered(unanswered);
            if (!unanswered) toast.error(reason ?? 'Not finished. Try again.');
        } finally {
            setIsDeleting(false);
        }
    };

    return (
        <div className="auth-page">
            <div className="auth-bg-decoration">
                <div className="auth-blob blob-1"></div>
                <div className="auth-blob blob-2"></div>
            </div>

            <div className="auth-container">
                {!isDeleted && (
                    <>
                        <div className="auth-header">
                            <div className="brand-logo">
                                <img src="/images/logo.png" alt="Classroom Chat Logo" />
                            </div>
                            <h1 className="auth-title">Delete account</h1>
                            <p className="auth-subtitle">Classroom Chat for Parents</p>
                            <p>Your account, your links to your children and your messages.</p>
                            <p>Your children’s accounts stay.</p>
                        </div>

                        <form onSubmit={handleSubmit} className="auth-form">
                            <div className="form-group">
                                <div className="input-wrapper">
                                    <input
                                        type="text"
                                        value={login}
                                        onChange={(e) => setLogin(e.target.value)}
                                        required
                                        placeholder="Username or Email"
                                        aria-label="Username or email"
                                        autoComplete="username"
                                        className="auth-input"
                                    />
                                    <User className="input-icon" size={18} />
                                </div>
                            </div>
                            <div className="form-group">
                                <div className="input-wrapper">
                                    <input
                                        type="password"
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        required
                                        placeholder="Password"
                                        aria-label="Password"
                                        autoComplete="current-password"
                                        className="auth-input"
                                    />
                                    <Lock className="input-icon" size={18} />
                                </div>
                            </div>
                            <button type="submit" className="btn-danger" disabled={isDeleting}>Delete account</button>
                        </form>

                        {(isUnanswered ?? isServerOffline) && (
                            <div className="auth-footer" role="alert">
                                <p>Classroom Chat is Sleeping</p>
                                <a href="/" className="auth-link auth-link-no-margin">Wake Up the Classroom Chat</a>
                            </div>
                        )}
                    </>
                )}
                <p className="auth-title text-center" role="status">{isDeleted && 'Account deleted.'}</p>
            </div>
        </div>
    );
};

export default DeleteAccount;
