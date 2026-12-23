import React, { useState } from 'react';
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import { Lock, Mail, ShieldCheck, ArrowRight, Eye, EyeOff } from 'lucide-react';
import client from '../../api/client';
import { getErrorMessage } from '../../utils/apiError';
import toast from 'react-hot-toast';
import './Auth.css';
import useMediaQuery from '../../hooks/useMediaQuery';
import useDocumentTitle from '../../hooks/useDocumentTitle';

const ResetPassword = () => {
    useDocumentTitle('Reset password');
    const [searchParams] = useSearchParams();
    const location = useLocation();
    const knownEmail = location.state?.email || searchParams.get('email');
    const [typedEmail, setTypedEmail] = useState('');
    const email = knownEmail || typedEmail.trim();
    const isNarrowest = useMediaQuery('(max-width: 360px)');
    
    const [code, setCode] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
    
    const [isLoading, setIsLoading] = useState(false);
    const navigate = useNavigate();
    
    const [isSending, setIsSending] = useState(false);

    // A code expires: send another one without starting over
    const sendNewCode = async () => {
        setIsSending(true);
        try {
            const res = await client.post('/api/auth/cognito/forgot-password', { email });
            if (res.data.success) toast.success('Verification code sent to your email!');
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to send verification code.'));
        } finally {
            setIsSending(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        
        if (newPassword !== confirmPassword) {
            toast.error("Passwords do not match.");
            return;
        }

        setIsLoading(true);
        try {
            const res = await client.post('/api/auth/cognito/confirm-forgot-password', { 
                email, 
                code, 
                new_password: newPassword 
            });
            
            if (res.data.success) {
                toast.success('Password reset successfully! Please log in.');
                navigate('/login');
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to reset password.'));
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="auth-page">
            <div className="auth-bg-decoration">
                <div className="auth-blob blob-1"></div>
                <div className="auth-blob blob-2"></div>
            </div>

            <div className="auth-container">
                <div className="auth-header">
                    <div className="brand-logo">
                        <img src="/images/logo.png" alt="Classroom Chat Logo" />
                    </div>
                    <h1 className="auth-title">Reset Password</h1>
                    {knownEmail && (
                        <p className="auth-subtitle">Enter the code sent to {knownEmail}</p>
                    )}
                </div>
                
                <form onSubmit={handleSubmit} className="auth-form" id="reset-password-form">
                    {!knownEmail && (
                        <div className="form-group">
                            <div className="input-wrapper">
                                <input
                                    type="email"
                                    value={typedEmail}
                                    onChange={(e) => setTypedEmail(e.target.value)}
                                    required
                                    placeholder="Email Address"
                                    aria-label="Email address"
                                    autoComplete="email"
                                    className="auth-input"
                                />
                                <Mail className="input-icon" size={18} />
                            </div>
                        </div>
                    )}
                    <div className="form-group">
                        <div className="input-wrapper">
                            <input 
                                type="text" 
                                value={code} 
                                onChange={(e) => setCode(e.target.value)} 
                                required
                                placeholder="6-Digit Verification Code"
                                aria-label="Verification code"
                                autoComplete="one-time-code"
                                className="auth-input"
                            />
                            <ShieldCheck className="input-icon" size={18} />
                        </div>
                    </div>
                    
                    <div className="form-group">
                        <div className="input-wrapper">
                            <input 
                                type={showPassword ? "text" : "password"} 
                                value={newPassword} 
                                onChange={(e) => setNewPassword(e.target.value)} 
                                required
                                placeholder="New Password"
                                aria-label="New password"
                                aria-describedby="new-password-hint"
                                autoComplete="new-password"
                                className="auth-input has-password-toggle"
                            />
                            <Lock className="input-icon" size={18} />
                            <button 
                                type="button" 
                                className="toggle-password-btn"
                                onClick={() => setShowPassword(!showPassword)}
                                aria-label="Show new password"
                                aria-pressed={showPassword}
                            >
                                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                            </button>
                        </div>
                        <p id="new-password-hint" className="auth-hint">At least 8 characters</p>
                    </div>
                    
                    <div className="form-group">
                        <div className="input-wrapper">
                            <input 
                                type={showConfirmPassword ? "text" : "password"} 
                                value={confirmPassword} 
                                onChange={(e) => setConfirmPassword(e.target.value)} 
                                required
                                placeholder={isNarrowest ? "Confirm Password" : "Confirm New Password"}
                                aria-label="Confirm new password"
                                autoComplete="new-password"
                                className="auth-input has-password-toggle"
                            />
                            <Lock className="input-icon" size={18} />
                            <button 
                                type="button" 
                                className="toggle-password-btn"
                                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                                aria-label="Show confirm new password"
                                aria-pressed={showConfirmPassword}
                            >
                                {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                            </button>
                        </div>
                    </div>
                    
                    <button 
                        type="submit" 
                        className="auth-button"
                        id="reset-password-submit-btn"
                        disabled={isLoading}
                    >
                        {isLoading ? (
                            <>
                                <div className="loading-spinner"></div>
                                Resetting...
                            </>
                        ) : (
                            <>
                                Reset Password <ArrowRight size={20} />
                            </>
                        )}
                    </button>
                    <button type="button" className="auth-link auth-link-no-margin" onClick={sendNewCode} disabled={!email || isLoading || isSending}>
                        Send a new code
                    </button>
                    {knownEmail && (
                        <Link to="/forgot-password" state={{ role: 'parent' }} className="auth-link auth-link-no-margin">Change email</Link>
                    )}
                </form>
                
                <div className="auth-footer mt-1-5rem">
                    <Link to="/login" className="auth-link auth-link-no-margin">Back to Log In</Link>
                </div>
            </div>
        </div>
    );
};

export default ResetPassword;
