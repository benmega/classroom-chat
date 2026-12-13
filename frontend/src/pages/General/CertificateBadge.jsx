import React from 'react';
import { Clock, AlertCircle } from 'lucide-react';
import '../../assets/css/sprite.css';

/**
 * A chapter's certificate badge (sprite art), drawn by state: full colour once earned,
 * greyed otherwise, with a clock while it waits for review and an alert when rejected.
 * Decorative: callers say the state in text.
 */
const CertificateBadge = ({ certSlug, state, size = 'sm' }) => (
    <span className={`cert-medal cert-medal-${size} cert-medal-${state}`} aria-hidden="true">
        <span className="cert-medal-art">
            <span className={`badge badge-${certSlug}`}></span>
        </span>
        {state === 'pending' && <Clock size={size === 'sm' ? 12 : 16} className="cert-medal-status" />}
        {state === 'rejected' && <AlertCircle size={size === 'sm' ? 12 : 16} className="cert-medal-status" />}
    </span>
);

export default CertificateBadge;
