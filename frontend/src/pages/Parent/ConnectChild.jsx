import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import useAuthStore from '../../store/useAuthStore';
import client from '../../api/client';
import { getErrorMessage } from '../../utils/apiError';
import { Loader2, CheckCircle, XCircle } from 'lucide-react';
import './ConnectChild.css';
import useDocumentTitle from '../../hooks/useDocumentTitle';

const ConnectChild = () => {
    useDocumentTitle('Connect to your child');
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const location = useLocation();
    const { user, isAuthenticated, completeTutorial } = useAuthStore();
    const postedCode = useRef(null);
    const redirectTimer = useRef(null);
    const [status, setStatus] = useState('loading');
    const [message, setMessage] = useState('Connecting to student...');
    
    const code = searchParams.get('code');

    useEffect(() => {
        if (!code) {
            setTimeout(() => {
                setStatus('error');
                setMessage('No connection code provided.');
            }, 0);
            return;
        }

        if (!isAuthenticated) {
            localStorage.setItem('pendingConnectionCode', code);
            navigate('/signup?role=parent', { state: { from: location.pathname + location.search } });
            return;
        }

        if (user?.role !== 'parent') {
            localStorage.removeItem('pendingConnectionCode');
            setTimeout(() => {
                setStatus('error');
                setMessage('You must be logged in as a parent to use this connection code.');
            }, 0);
            return;
        }

        // Post once per code; StrictMode and user-object changes re-run this effect
        if (postedCode.current === code) {
            return;
        }
        postedCode.current = code;

        const connectChild = async () => {
            try {
                const res = await client.post('/api/parents/connect/code', { code });
                const payload = res.data?.data || res.data;
                setStatus('success');
                setMessage(payload?.already_linked ? 'Student account already linked!' : 'Successfully linked student account!');
                if (!user.has_seen_tutorial) {
                    completeTutorial();
                }
                localStorage.removeItem('pendingConnectionCode');
                redirectTimer.current = setTimeout(() => {
                    navigate('/parent/dashboard');
                }, 3000);
            } catch (err) {
                setStatus('error');
                setMessage(getErrorMessage(err, 'Failed to connect. The code might be invalid or already used.'));
                localStorage.removeItem('pendingConnectionCode');
            }
        };

        connectChild();
    }, [code, isAuthenticated, user, navigate, location, completeTutorial]);

    // Leaving the page cancels the pending redirect to the dashboard
    useEffect(() => () => clearTimeout(redirectTimer.current), []);

    return (
        <div className="connect-child-page">
            <div className="connect-child-card" role="status">
                {status === 'loading' && (
                    <>
                        <Loader2 className="spinner" size={48} />
                        <h2>Processing...</h2>
                        <p>{message}</p>
                    </>
                )}
                {status === 'success' && (
                    <>
                        <CheckCircle className="icon-success" size={48} />
                        <h2>Connected!</h2>
                        <p>{message}</p>
                        <p className="redirect-text">Redirecting to your dashboard...</p>
                    </>
                )}
                {status === 'error' && (
                    <>
                        <XCircle className="icon-error" size={48} />
                        <h2>Connection Failed</h2>
                        <p>{message}</p>
                        <button className="btn-primary" onClick={() => navigate('/parent/dashboard')}>
                            Go to Dashboard
                        </button>
                    </>
                )}
            </div>
        </div>
    );
};

export default ConnectChild;
