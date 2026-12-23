import React, { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams, useLocation, useNavigate } from 'react-router-dom';
import { User, Lock, UserPlus, CheckCircle, Mail, ShieldCheck, ArrowRight, Eye, EyeOff } from 'lucide-react';
import client from '../../api/client';
import useAuthStore from '../../store/useAuthStore';
import { getErrorMessage } from '../../utils/apiError';
import toast from 'react-hot-toast';
import './Auth.css';
import useDocumentTitle from '../../hooks/useDocumentTitle';

const Signup = () => {
    useDocumentTitle('Sign up');
    const [searchParams] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();
    const { login, loginParentCognito } = useAuthStore();
    const roleParam = searchParams.get('role');
    const defaultRole = roleParam === 'parent' ? 'parent' : 'student';
    
    const [selectedRole, setSelectedRole] = useState(defaultRole);
    const [mode, setMode] = useState('signup');
    
    const [username, setUsername] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);
    const [code, setCode] = useState('');
    
    const [isLoading, setIsLoading] = useState(false);
    const [isSuccess, setIsSuccess] = useState(false);
    const successHeadingRef = useRef(null);

    // The form and its focused button are gone: move focus to what replaced them
    useEffect(() => {
        if (isSuccess) successHeadingRef.current?.focus();
    }, [isSuccess]);

    useEffect(() => {
        if (roleParam === 'student' || roleParam === 'parent') {
            setSelectedRole(roleParam);
        }
    }, [roleParam]);

    const resendCode = async () => {
        try {
            await client.post('/api/auth/cognito/resend', { email });
            toast.success('Verification code sent to your email!');
        } catch (error) {
            toast.error(getErrorMessage(error, 'Could not send the code.'));
        }
    };

    // Parents go back to what sent them here, or on to a connection code that was waiting for an account
    const parentDestination = () => {
        const pendingCode = localStorage.getItem('pendingConnectionCode');
        return location.state?.from || (pendingCode ? `/parent/connect?code=${pendingCode}` : '/parent/dashboard');
    };

    // Moving through the router, not by loading the page, keeps a toast raised on the way out
    const goToLogin = () => navigate('/login', { state: location.state });

    // The signup was refused because the account exists: try to log in with what was typed
    const logInExistingParent = async () => {
        const result = await loginParentCognito(email, password);
        if (result.success) {
            toast.success('Account found! Logging you in...');
            navigate(parentDestination(), { replace: true });
        } else if (result.unconfirmed) {
            await resendCode();
            setCode('');
            setMode('verify');
        } else {
            toast.error(result.error || 'Account exists. Please log in.');
            goToLogin();
        }
    };

    const logInExistingStudent = async () => {
        const result = await login(username, password);
        if (result.success) {
            toast.success('Account found! Logging you in...');
            navigate(location.state?.from || '/', { replace: true });
        } else if (result.twoFactor) {
            // The code step lives on the login page
            toast.success('Account found! Please log in.');
            goToLogin();
        } else {
            // A wrong password and an account still awaiting approval each come with their own reason
            toast.error(`Account exists. ${result.error}`);
            goToLogin();
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (password !== confirmPassword) {
            toast.error("Passwords do not match.");
            return;
        }
        if (password.length < 8) {
            toast.error("Password must be at least 8 characters long.");
            return;
        }
        setIsLoading(true);
        try {
            if (selectedRole === 'parent') {
                const res = await client.post('/api/auth/cognito/register', { email, password });
                if (res.data.success) {
                    toast.success('Verification code sent to your email!');
                    setMode('verify');
                }
            } else {
                const payload = { username, password };

                // eslint-disable-next-line
                const response = await client.post('/user/signup', payload);
                
                setIsSuccess(true);
            }
        } catch (error) {
            const errorMsg = getErrorMessage(error, '');
            if (selectedRole === 'parent' && errorMsg.includes('already exists')) {
                await logInExistingParent();
            } else if (selectedRole !== 'parent' && error.response?.status === 409 && errorMsg === 'Username already exists.') {
                await logInExistingStudent();
            } else {
                toast.error(errorMsg || 'Signup failed.');
            }
        } finally {
            setIsLoading(false);
        }
    };

    // Apart from the verify call: once the code is accepted, a failed login is not a failed verification,
    // and the used code must not be offered again
    const logInVerified = async () => {
        const result = await loginParentCognito(email, password);
        if (result.success) {
            navigate(parentDestination(), { replace: true });
        } else {
            toast.error('Email verified, but logging in failed. Please log in.');
            goToLogin();
        }
    };

    const handleVerify = async (e) => {
        e.preventDefault();
        setIsLoading(true);
        try {
            const res = await client.post('/api/auth/cognito/verify', { email, code });
            if (res.data.success) {
                toast.success('Email verified! Logging you in...');
                await logInVerified();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Verification failed.'));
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
                    <h1 className="auth-title">
                        {selectedRole === 'student' ? 'Welcome new student' : 'Welcome new parent'}
                    </h1>
                    {mode === 'verify' && (
                        <p className="auth-subtitle">
                            Check your email for the verification code
                        </p>
                    )}
                </div>
                
                {isSuccess ? (
                    <div className="auth-success-message">
                        <CheckCircle size={48} className="success-icon" />
                        <h2 ref={successHeadingRef} tabIndex={-1}>Request Submitted!</h2>
                        <p>Your account is now awaiting administrator approval. You'll be able to log in once an admin has reviewed your registration.</p>
                        <Link to="/login" state={location.state} className="auth-button success">
                            Back to Login
                        </Link>
                    </div>
                ) : mode === 'verify' ? (
                    <form onSubmit={handleVerify} className="auth-form">
                        <div className="form-group">
                            <div className="input-wrapper">
                                <input 
                                    type="text" 
                                    value={code} 
                                    onChange={(e) => setCode(e.target.value)} 
                                    required
                                    placeholder="6-Digit Code"
                                    aria-label="Verification code"
                                    autoComplete="one-time-code"
                                    id="verificationCode"
                                    // eslint-disable-next-line jsx-a11y/no-autofocus
                                    autoFocus
                                    className="auth-input"
                                />
                                <ShieldCheck className="input-icon" size={18} />
                            </div>
                        </div>
                        <button type="submit" className="auth-button" disabled={isLoading}>
                            {isLoading ? (
                                <>
                                    <div className="loading-spinner"></div>
                                    Verifying...
                                </>
                            ) : (
                                <>Verify Code <ArrowRight size={20} /></>
                            )}
                        </button>
                        <button type="button" className="auth-link auth-link-no-margin" onClick={resendCode} disabled={isLoading}>
                            Resend code
                        </button>
                        <button type="button" className="auth-link auth-link-no-margin" onClick={() => { setCode(''); setMode('signup'); }}>
                            Change email
                        </button>
                    </form>
                ) : (
                    <form onSubmit={handleSubmit} className="auth-form" id="signup-form">
                        <div className="auth-role-selector-container">
                            <button 
                                type="button"
                                className={`auth-role-btn ${selectedRole === 'student' ? 'active' : 'inactive'}`}
                                onClick={() => setSelectedRole('student')}
                                aria-pressed={selectedRole === 'student'}
                            >
                                Student
                            </button>
                            <button 
                                type="button"
                                className={`auth-role-btn ${selectedRole === 'parent' ? 'active' : 'inactive'}`}
                                onClick={() => setSelectedRole('parent')}
                                aria-pressed={selectedRole === 'parent'}
                            >
                                Parent
                            </button>
                        </div>

                        {selectedRole === 'parent' ? (
                            <div className="form-group">
                                <div className="input-wrapper">
                                    <input 
                                        type="email" 
                                        id="email"
                                        value={email} 
                                        onChange={(e) => setEmail(e.target.value)} 
                                        required
                                        placeholder="Email Address"
                                        aria-label="Email address"
                                        autoComplete="email"
                                        className="auth-input"
                                    />
                                    <Mail className="input-icon" size={18} />
                                </div>
                            </div>
                        ) : (
                            <div className="form-group">
                                <div className="input-wrapper">
                                    <input 
                                        type="text" 
                                        id="username"
                                        value={username} 
                                        onChange={(e) => setUsername(e.target.value)} 
                                        required
                                        pattern="[a-zA-Z0-9_]{3,30}"
                                        title="Username must be 3-30 chars: letters, numbers, or underscores only."
                                        placeholder="Username"
                                        aria-label="Username"
                                        autoComplete="username"
                                        className="auth-input"
                                    />
                                    <User className="input-icon" size={18} />
                                </div>
                            </div>
                        )}
                        
                        <div className="form-group">
                            <div className="input-wrapper">
                                <input 
                                    type={showPassword ? "text" : "password"} 
                                    id="password"
                                    value={password} 
                                    onChange={(e) => setPassword(e.target.value)} 
                                    required
                                    placeholder="Password"
                                    aria-label="Password"
                                    aria-describedby="password-hint"
                                    autoComplete="new-password"
                                    className="auth-input has-password-toggle"
                                />
                                <Lock className="input-icon" size={18} />
                                <button 
                                    type="button" 
                                    className="toggle-password-btn"
                                    onClick={() => setShowPassword(!showPassword)}
                                    aria-label="Show password"
                                    aria-pressed={showPassword}
                                >
                                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                                </button>
                            </div>
                            <p id="password-hint" className="auth-hint">At least 8 characters</p>
                        </div>
                        
                        <div className="form-group">
                            <div className="input-wrapper">
                                <input 
                                    type={showConfirmPassword ? "text" : "password"} 
                                    id="confirmPassword"
                                    value={confirmPassword} 
                                    onChange={(e) => setConfirmPassword(e.target.value)} 
                                    required
                                    placeholder="Confirm Password"
                                    aria-label="Confirm password"
                                    autoComplete="new-password"
                                    className="auth-input has-password-toggle"
                                />
                                <Lock className="input-icon" size={18} />
                                <button 
                                    type="button" 
                                    className="toggle-password-btn"
                                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                                    aria-label="Show confirm password"
                                    aria-pressed={showConfirmPassword}
                                >
                                    {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                                </button>
                            </div>
                        </div>
                        
                        <button 
                            type="submit" 
                            className="auth-button"
                            id="signup-submit-btn"
                            disabled={isLoading}
                        >
                            {isLoading ? (
                                <>
                                    <div className="loading-spinner"></div>
                                    Requesting...
                                </>
                            ) : (
                                <>
                                    Request Access <UserPlus size={20} />
                                </>
                            )}
                        </button>
                    </form>
                )}
                
                <div className="auth-footer mt-1-5rem">
                    <span className="auth-footer-text">Already have an account?</span>
                    <Link to="/login" state={location.state} className="auth-link ml-sm">Log In</Link>
                </div>
            </div>
        </div>
    );
};

export default Signup;
