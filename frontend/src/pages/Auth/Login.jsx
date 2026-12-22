import React, { useState } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import { User, Lock, ArrowRight, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import useAuthStore from '../../store/useAuthStore';
import client from '../../api/client';
import { getErrorMessage } from '../../utils/apiError';
import toast from 'react-hot-toast';
import './Auth.css';
import useDocumentTitle from '../../hooks/useDocumentTitle';

const Login = () => {
    useDocumentTitle('Log in');
    const { login, loginParentCognito, verifyTwoFactor } = useAuthStore();
    const [usernameOrEmail, setUsernameOrEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [twoFactor, setTwoFactor] = useState(null);
    const [code, setCode] = useState('');
    const [unconfirmed, setUnconfirmed] = useState(false);
    const navigate = useNavigate();
    const location = useLocation();

    const finishLogin = (result) => {
        toast.success('Login successful!');
        if (result.awarded_duck) {
            const reward = result.daily_ducks > 1 ? `${result.daily_ducks} daily ducks` : 'Daily duck';
            toast.success(`Welcome! ${reward} awarded.`, { icon: '🦆' });
        }

        // A stored connection code is a parent's: any other role drops it instead of being sent to it
        const pendingCode = localStorage.getItem('pendingConnectionCode');
        if (result.role !== 'parent') localStorage.removeItem('pendingConnectionCode');
        const fromPath = location.state?.from
            || (pendingCode && result.role === 'parent' ? `/parent/connect?code=${pendingCode}` : null);

        // replace: the sign-in page must not stay in history, and the route guard may already
        // have replaced it with the destination, which a plain push would then duplicate.
        if (fromPath) {
            navigate(fromPath, { replace: true });
        } else if (result.role === 'parent') {
            navigate('/parent/dashboard', { replace: true });
        } else if (result.role === 'observer') {
            navigate('/observer/dashboard', { replace: true });
        } else {
            const currentUser = useAuthStore.getState().user;
            if (currentUser?.role === 'student' && currentUser?.slug) {
                navigate(`/course-progress/${currentUser.slug}`, { replace: true });
            } else {
                navigate('/chat', { replace: true });
            }
        }
    };

    const backToPassword = () => {
        setTwoFactor(null);
        setCode('');
    };

    const resendCode = async () => {
        try {
            await client.post('/api/auth/cognito/resend', { email: usernameOrEmail });
            toast.success('Verification code sent to your email!');
            return true;
        } catch (error) {
            toast.error(getErrorMessage(error, 'Could not send the code.'));
            return false;
        }
    };

    const backFromConfirm = () => {
        setUnconfirmed(false);
        setCode('');
    };

    const handleConfirm = async (e) => {
        e.preventDefault();
        setIsLoading(true);
        try {
            await client.post('/api/auth/cognito/verify', { email: usernameOrEmail, code });
            const result = await loginParentCognito(usernameOrEmail, password);
            if (result.success) {
                finishLogin(result);
            } else {
                toast.error(result.error || 'Invalid credentials.');
                backFromConfirm();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Verification failed.'));
            setCode('');
        } finally {
            setIsLoading(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setIsLoading(true);
        try {
            let result;
            if (usernameOrEmail.includes('@')) {
                result = await loginParentCognito(usernameOrEmail, password);
            } else {
                result = await login(usernameOrEmail, password);
            }

            if (result.twoFactor) {
                setTwoFactor(result.twoFactor);
            } else if (result.success) {
                finishLogin(result);
            } else if (result.unconfirmed) {
                setCode('');
                setUnconfirmed(true);
                await resendCode();
            } else {
                toast.error(result.error || 'Invalid credentials.');
            }
        } catch {
            toast.error('An unexpected error occurred. Please try again.');
        } finally {
            setIsLoading(false);
        }
    };

    const handleVerify = async (e) => {
        e.preventDefault();
        setIsLoading(true);
        try {
            const result = await verifyTwoFactor(code);
            if (result.success) {
                finishLogin(result);
            } else {
                toast.error(result.error || 'Verification failed.');
                if (result.expired) {
                    setPassword('');
                    backToPassword();
                } else {
                    setCode('');
                }
            }
        } catch {
            toast.error('An unexpected error occurred. Please try again.');
        } finally {
            setIsLoading(false);
        }
    };

    const groupedSecret = twoFactor?.secret?.replace(/\s/g, '').match(/.{1,4}/g)?.join(' ');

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
                        {/* A non-breaking hyphen: the narrow heading column would otherwise wrap at it */}
                        {unconfirmed ? 'Verify email' : !twoFactor ? 'Welcome Back' : twoFactor.mode === 'setup' ? 'Set up two‑factor' : 'Two‑factor code'}
                    </h1>
                </div>

                {unconfirmed ? (
                <form onSubmit={handleConfirm} className="auth-form" id="confirm-form">
                    <div className="form-group">
                        <div className="input-wrapper">
                            <input
                                type="text"
                                id="confirmation-code"
                                value={code}
                                onChange={(e) => setCode(e.target.value)}
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                placeholder="6-Digit Code"
                                aria-label="Verification code"
                                required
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
                            <>
                                Verify <ArrowRight size={20} />
                            </>
                        )}
                    </button>
                    <button type="button" className="auth-link auth-link-no-margin" onClick={resendCode} disabled={isLoading}>
                        Resend code
                    </button>
                    <button type="button" className="auth-link auth-link-no-margin" onClick={backFromConfirm}>
                        Back
                    </button>
                </form>
                ) : twoFactor ? (
                <form onSubmit={handleVerify} className="auth-form" id="two-factor-form">
                    {twoFactor.mode === 'setup' && (
                        <div className="two-factor-setup">
                            <img className="two-factor-qr" src={twoFactor.qr} alt="QR code for your authenticator app" />
                            <p>Scan with your authenticator app, then enter the code.</p>
                            <code className="two-factor-secret">{groupedSecret}</code>
                        </div>
                    )}

                    <div className="form-group">
                        <div className="input-wrapper">
                            <input
                                type="text"
                                id="two-factor-code"
                                value={code}
                                onChange={(e) => setCode(e.target.value)}
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                placeholder="Authenticator code"
                                aria-label="Authenticator code"
                                required
                                // eslint-disable-next-line jsx-a11y/no-autofocus
                                autoFocus
                                maxLength={7}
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
                            <>
                                Verify <ArrowRight size={20} />
                            </>
                        )}
                    </button>
                    <button type="button" className="auth-link auth-link-no-margin" onClick={backToPassword}>
                        Back
                    </button>
                </form>
                ) : (
                <form onSubmit={handleSubmit} className="auth-form" id="login-form">
                    <div className="form-group">
                        <div className="input-wrapper">
                            <input
                                type="text"
                                id="usernameOrEmail"
                                value={usernameOrEmail}
                                onChange={(e) => setUsernameOrEmail(e.target.value)}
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
                                type={showPassword ? "text" : "password"}
                                id="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                required
                                placeholder="Password"
                                aria-label="Password"
                                autoComplete="current-password"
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
                    </div>

                    <button
                        type="submit"
                        className="auth-button"
                        id="login-submit-btn"
                        disabled={isLoading}
                    >
                        {isLoading ? (
                            <>
                                <div className="loading-spinner"></div>
                                Logging in...
                            </>
                        ) : (
                            <>
                                Login <ArrowRight size={20} />
                            </>
                        )}
                    </button>
                </form>
                )}

                <div className="auth-footer auth-footer-container">
                    <div className="auth-footer-links">
                        <Link to="/signup" state={location.state} className="auth-link auth-link-no-margin">New Student</Link>
                        <span className="auth-divider">|</span>
                        <Link to="/signup?role=parent" className="auth-link auth-link-no-margin">New Parent</Link>
                    </div>
                    <div className="auth-center">
                        <Link to="/forgot-password" className="auth-link auth-link-forgot">Forgot Password?</Link>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default Login;
