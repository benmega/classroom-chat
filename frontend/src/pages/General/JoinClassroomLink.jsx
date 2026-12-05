import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import useAuthStore from '../../store/useAuthStore';
import client from '../../api/client';
import { getErrorMessage } from '../../utils/apiError';
import { Loader2, CheckCircle, XCircle } from 'lucide-react';
import '../Parent/ConnectChild.css';
import useDocumentTitle from '../../hooks/useDocumentTitle';

const JoinClassroomLink = () => {
    useDocumentTitle('Join a class');
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const location = useLocation();
    const { user, isAuthenticated } = useAuthStore();
    const code = searchParams.get('code');
    
    const postedCode = useRef(null);
    const [status, setStatus] = useState(code ? 'loading' : 'error');
    const [message, setMessage] = useState(code ? 'Joining classroom...' : 'No classroom code provided.');

    useEffect(() => {
        if (!code) {
            return;
        }

        if (!isAuthenticated) {
            localStorage.setItem('pendingClassroomCode', code);
            navigate('/login', { state: { from: location.pathname + location.search } });
            return;
        }

        if (user?.role === 'parent') {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setStatus('error');
            setMessage('Parent accounts cannot join classrooms.');
            return;
        }

        // Post once per code; StrictMode and user-object changes re-run this effect
        if (postedCode.current === code) {
            return;
        }
        postedCode.current = code;

        const joinClassroom = async () => {
            try {
                const res = await client.post('/api/classroom/join', { code });
                const payload = res.data?.data || res.data;
                const name = payload?.classroom?.name || '';
                const verb = payload?.already_enrolled ? 'You are already in' : 'Successfully joined';
                setStatus('success');
                setMessage(name ? `${verb} "${name}"!` : `${verb} classroom!`);
                localStorage.removeItem('pendingClassroomCode');
                setTimeout(() => navigate('/submit-work'), 2500);
            } catch (err) {
                setStatus('error');
                setMessage(getErrorMessage(err, 'Failed to join. The code might be invalid.'));
                localStorage.removeItem('pendingClassroomCode');
            }
        };

        joinClassroom();
    }, [code, isAuthenticated, user, navigate, location]);

    return (
        <div className="connect-child-page join-class-page">
            <div className="connect-child-card">
                {status === 'loading' && (
                    <>
                        <Loader2 className="spinner" size={48} />
                        <h2>Joining Classroom...</h2>
                        <p>{message}</p>
                    </>
                )}
                {status === 'success' && (
                    <>
                        <CheckCircle className="icon-success" size={48} />
                        <h2>Joined!</h2>
                        <p>{message}</p>
                        <p className="redirect-text">Redirecting...</p>
                    </>
                )}
                {status === 'error' && (
                    <>
                        <XCircle className="icon-error" size={48} />
                        <h2>Could Not Join</h2>
                        <p>{message}</p>
                        <button className="btn-primary" onClick={() => navigate('/submit-work')}>
                            Go Back
                        </button>
                    </>
                )}
            </div>
        </div>
    );
};

export default JoinClassroomLink;
