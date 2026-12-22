import React from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { User as UserIcon, Trash2, Globe, Radio, Users, UserPlus, Reply } from 'lucide-react';
import SmartImage from '../common/SmartImage';
import Linkify from '../common/Linkify';
import { getApiUrl } from '../../utils/apiUrl';
import { parseServerDate } from '../../utils/formatters';

const HIGHLIGHT_MS = 1500;

// Brings the quoted message into view and marks it for a moment
const showOriginal = (id) => {
    const original = document.querySelector(`[data-message-id="${id}"]`);
    if (!original) {
        toast('Scroll up to load that message');
        return;
    }
    original.scrollIntoView?.({ block: 'center' });
    original.classList.add('highlighted');
    setTimeout(() => original.classList.remove('highlighted'), HIGHLIGHT_MS);
};

const ChatMessage = React.memo(({ msg, user, onDelete, onReply, isConsecutive }) => {
    const borderSpeed = '1.5s';
    const isOwnMessage = user && msg && user.id === msg.user_id;
    // The server refuses messages from parents and observers
    const canReply = Boolean(onReply && user) && !['parent', 'observer'].includes(user.role);
    const quote = msg.reply_to;
    const authorName = msg.user_name || 'Unknown';
    const sentAt = msg.created_at ? parseServerDate(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Just now';

    const avatar = (
        <div
            className={`avatar-container ${msg.has_animated_border ? "perk-animated-border" : ""}`}
            style={msg.has_animated_border ? {
                '--border-speed': borderSpeed,
                ...(msg.animated_border_color ? { '--border-color': msg.animated_border_color } : {})
            } : {}}
        >
            {msg.user_profile_pic ? (
                <SmartImage
                    src={getApiUrl(`/user/profile_pictures/${msg.user_profile_pic}`)}
                    alt=""
                    fallbackType="avatar"
                />
            ) : (
                <UserIcon size={20} />
            )}
        </div>
    );

    return (
        <div
            className={`chat-message-group ${isOwnMessage ? 'own-message' : 'other-message'} ${isConsecutive ? 'consecutive' : ''}`}
            data-message-id={msg.id}
            role="article"
            aria-label={`${authorName}, ${sentAt}`}
        >
            <div className="message-row">
                {!isConsecutive ? (
                    // Deleted users have no profile to link to: keep the avatar but not a dead link.
                    msg.slug ? (
                        <Link
                            to={`/profile/${msg.slug}`}
                            className="avatar-link"
                            aria-label={`View ${msg.user_name || 'user'}'s profile`}
                        >
                            {avatar}
                        </Link>
                    ) : (
                        <div className="avatar-link">{avatar}</div>
                    )
                ) : (
                    <div className="chat-avatar-placeholder" />
                )}
                <div className="message-content-wrapper">
                    {!isConsecutive && (
                        <div className="message-header">
                            <span className="message-author">{authorName}</span>
                            
                            <div className="message-targeting-info">
                                {msg.is_global && (
                                    <Globe size={12} color="var(--primary-color)" className="icon-globe" title="Global Post" />
                                )}
                                
                                {(user?.role === 'admin' || user?.id === msg.user_id) && !msg.is_global && (
                                    <>
                                        {msg.target_live && (
                                            <span className="targeting-badge">
                                                <Radio size={10} /> Live
                                            </span>
                                        )}
                                        {msg.target_classrooms?.length === 1 ? (
                                            <span className="targeting-badge">
                                                <Users size={10} /> {msg.target_classrooms[0]}
                                            </span>
                                        ) : msg.target_classrooms?.length > 1 ? (
                                            <span className="targeting-badge" title={msg.target_classrooms.join(', ')}>
                                                <Users size={10} /> {msg.target_classrooms.length} Classes
                                            </span>
                                        ) : null}

                                        {msg.target_users?.length === 1 ? (
                                            <span className="targeting-badge user-badge">
                                                <UserPlus size={10} /> {msg.target_users[0]}
                                            </span>
                                        ) : msg.target_users?.length > 1 ? (
                                            <span className="targeting-badge user-badge" title={msg.target_users.join(', ')}>
                                                <UserPlus size={10} /> {msg.target_users.length} Students
                                            </span>
                                        ) : null}
                                    </>
                                )}
                            </div>

                            <span className="chat-message-timestamp">
                                {sentAt}
                            </span>
                        </div>
                    )}
                    <div className="message-body-row">
                        <div className={`message-bubble message-bubble-container ${msg.chat_font_color ? "perk-chat-font" : ""}`} style={msg.chat_font_color ? { "--chat-font-color": msg.chat_font_color } : {}}>
                            {quote && (quote.is_deleted ? (
                                <div className="reply-quote reply-quote-deleted">Message deleted</div>
                            ) : (
                                <button type="button" className="reply-quote" onClick={() => showOriginal(quote.id)}>
                                    <span className="reply-quote-author">{quote.user_name}</span>
                                    <span className="reply-quote-text">{quote.content}</span>
                                </button>
                            ))}
                            <Linkify text={msg.content} isUserMessage={false} />
                        </div>
                        {canReply && (
                            <button
                                type="button"
                                onClick={() => onReply(msg)}
                                className="reply-message-btn"
                                title="Reply"
                                aria-label={`Reply to ${msg.user_name || 'Unknown'}`}
                            >
                                <Reply size={16} />
                            </button>
                        )}
                        {(user?.role === 'admin' || user?.id === msg.user_id) && (
                            <button 
                                onClick={() => onDelete(msg.id)}
                                className="delete-message-btn"
                                title="Delete Post"
                                aria-label="Delete post"
                            >
                                <Trash2 size={16} />
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
});

export default ChatMessage;
