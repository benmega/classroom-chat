import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { 
  Send, 
  Smile, 
  Globe, 
  Users, 
  Radio, 
  UserPlus, 
  X 
} from 'lucide-react';
const EmojiPicker = React.lazy(() => import('emoji-picker-react'));
import client from '../../api/client';
import { getSocket } from '../../hooks/useChatSocket';
import { SOCKET_EVENTS } from '../../constants/socketEvents';
import SandboxArcadeModal from '../../components/chat/SandboxArcadeModal';
import './Chat.css';

import ChatMessage from '../../components/chat/ChatMessage';
import MultiSelectDropdown from '../../components/chat/MultiSelectDropdown';
import Skeleton, { SkeletonGroup } from '../../components/common/Skeleton';
import { useFeedLogic } from '../../hooks/useFeedLogic';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMediaQuery from '../../hooks/useMediaQuery';

const Chat = ({ filterClassroomId = null }) => {
  useDocumentTitle('Chat', !filterClassroomId);
  const isPhone = useMediaQuery('(max-width: 800px)');
  const isNarrow = useMediaQuery('(max-width: 640px)');
  const {
    user,
    messages,
    newMessage,
    loading,
    feedError,
    retryFeed,
    isLoadingMore,
    hasMore,
    showEmojiPicker,
    setShowEmojiPicker,
    classrooms,
    hasNoClass,
    users,
    contextLoading,
    isGlobal,
    setIsGlobal,
    targetLive,
    setTargetLive,
    targetClassrooms,
    setTargetClassrooms,
    targetUsers,
    setTargetUsers,
    scrollRef,
    textareaRef,
    emojiPickerRef,
    handleSendMessage,
    handleTextareaKeyDown,
    handleTextareaChange,
    onEmojiClick,
    handleDeleteMessage,
    replyTo,
    startReply,
    cancelReply,
    file,
    setFile,
    handleScroll,
    cooldown,
    isSending
  } = useFeedLogic(filterClassroomId);

  const fileInputRef = React.useRef(null);
  const emojiToggleRef = React.useRef(null);
  const emojiDialogRef = React.useRef(null);
  const replyTargetId = React.useId();

  // The emoji picker takes focus when it opens, and Escape closes it
  useEffect(() => {
    if (!showEmojiPicker) return undefined;
    emojiDialogRef.current?.focus();
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      setShowEmojiPicker(false);
      // Back to the toggle, unless the user has already moved somewhere else
      if (emojiPickerRef.current?.contains(document.activeElement)) emojiToggleRef.current?.focus();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [showEmojiPicker, setShowEmojiPicker, emojiPickerRef]);

  // Nobody would receive the post. A file, a reply or a Live post still has someone to reach.
  const needsClass = Boolean(hasNoClass) && !targetLive && !replyTo && !file;
  const charCountId = React.useId();
  const maxLength = user?.role === 'admin' ? 4000 : 500;
  const charsLeft = maxLength - (newMessage?.length ?? 0);
  const showCharCount = charsLeft <= 50;

  // The browser drops whatever does not fit without a word
  const handlePaste = (e) => {
    const el = e.target;
    if (el.readOnly) return;
    const pasted = (e.clipboardData?.getData('text') ?? '').replace(/\r\n/g, '\n');
    const kept = el.value.length - (el.selectionEnd - el.selectionStart);
    if (kept + pasted.length > maxLength) toast.error(`Message shortened to ${maxLength} characters.`);
  };

  const [isArcadeModalOpen, setIsArcadeModalOpen] = useState(false);
  const [sandboxStatusMap, setSandboxStatusMap] = useState({});

  const targetClassroomIds = React.useMemo(() => {
    if (filterClassroomId) return [String(filterClassroomId)];
    return (classrooms || [])
      .filter(c => c.id !== 'global')
      .map(c => String(c.id));
  }, [filterClassroomId, classrooms]);

  useEffect(() => {
    // The context may still bring the status, so nothing is asked for before it has answered
    if (contextLoading || targetClassroomIds.length === 0) return;
    let isMounted = true;

    targetClassroomIds.forEach((cid) => {
      const known = classrooms?.find((c) => String(c.id) === cid)?.sandbox_active;
      if (known !== undefined) {
        setSandboxStatusMap(prev => ({
          ...prev,
          [cid]: Boolean(known)
        }));
        return;
      }

      client.get(`/api/classrooms/${cid}/sandbox-status`)
        .then((res) => {
          if (isMounted && res?.data) {
            setSandboxStatusMap(prev => ({
              ...prev,
              [cid]: Boolean(res.data.sandbox_active)
            }));
          }
        })
        .catch((err) => {
          console.error(`Failed to fetch sandbox status for classroom ${cid}:`, err);
        });
    });

    return () => {
      isMounted = false;
    };
  }, [targetClassroomIds, classrooms, contextLoading]);

  const activeSandboxClassroomId = React.useMemo(() => {
    if (filterClassroomId) {
      return sandboxStatusMap[String(filterClassroomId)] ? String(filterClassroomId) : null;
    }
    const activeCid = targetClassroomIds.find(cid => sandboxStatusMap[cid] === true);
    if (activeCid) return activeCid;

    const activeFromClassroom = classrooms?.find(
      c => targetClassroomIds.includes(String(c.id)) && c.sandbox_active
    );
    return activeFromClassroom ? String(activeFromClassroom.id) : null;
  }, [filterClassroomId, targetClassroomIds, sandboxStatusMap, classrooms]);

  const isSandboxActive = Boolean(activeSandboxClassroomId);

  const modalClassroomId = activeSandboxClassroomId || filterClassroomId || (classrooms && classrooms.find(c => c.id !== 'global')?.id) || user?.classroom_id || null;

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const handleSandboxStatusChanged = (data) => {
      if (!data || data.classroom_id === undefined) return;
      const cid = String(data.classroom_id);

      const isTarget = filterClassroomId
        ? cid === String(filterClassroomId)
        : (targetClassroomIds.length === 0 || targetClassroomIds.includes(cid));

      if (isTarget) {
        const active = Boolean(data.sandbox_active);
        setSandboxStatusMap(prev => ({
          ...prev,
          [cid]: active
        }));

        if (active) {
          toast.success('All Tests Passed! Sandbox Mode is Active!', {
            duration: 5000,
          });
        }
      }
    };

    socket.on(SOCKET_EVENTS.SANDBOX_STATUS_CHANGED, handleSandboxStatusChanged);
    return () => {
      socket.off(SOCKET_EVENTS.SANDBOX_STATUS_CHANGED, handleSandboxStatusChanged);
    };
  }, [filterClassroomId, targetClassroomIds]);

  if (loading) return (
    <SkeletonGroup className="feed-loading-skeleton-container p-2rem" label="Loading Feed...">
      <div className="feed-main w-100">
        <div className="feed-messages-list d-flex flex-col gap-1-5rem">
          {[1, 2, 3].map(i => (
            <div key={i} className="message-wrapper chat-skeleton-message">
              <Skeleton height="40px" width="40px" borderRadius="50%" className="flex-shrink-0" />
              <div className="flex-1">
                <div className="d-flex gap-sm mb-sm align-center">
                  <Skeleton height="18px" width="100px" />
                  <Skeleton height="14px" width="60px" />
                </div>
                <Skeleton height="16px" className="mb-6px" />
                <Skeleton height="16px" width="80%" />
              </div>
            </div>
          ))}
        </div>
        <div className="feed-input-area mt-2rem opacity-60">
          <div className="feed-input-wrapper-container chat-skeleton-input">
            <Skeleton height="60px" className="mb-md" />
            <div className="d-flex justify-between align-center">
              <Skeleton height="36px" width="120px" borderRadius="18px" />
              <Skeleton height="36px" width="80px" borderRadius="18px" />
            </div>
          </div>
        </div>
      </div>
    </SkeletonGroup>
  );

  return (
    <div data-testid="feed-container" className="feed-container">
      <div className="feed-main">
        {isSandboxActive && (
          <div 
            className="sandbox-sticky-banner" 
            data-testid="sandbox-chat-banner"
          >
            <div className="sandbox-sticky-banner-content">
              <span className="sandbox-sticky-banner-title">
                All Tests Passed! Sandbox Mode is Active!
              </span>
            </div>
            <button
              type="button"
              className="sandbox-sticky-banner-btn"
              onClick={(e) => {
                e.stopPropagation();
                setIsArcadeModalOpen(true);
              }}
            >
              Enter Sandbox Arcade
            </button>
          </div>
        )}

        <div 
          ref={scrollRef}
          data-testid="feed-messages" className="feed-messages"
          onScroll={handleScroll}
        >
          <div className="feed-messages-inner" role="feed" aria-label="Messages" aria-busy={isLoadingMore}>
            {!hasMore && messages.length > 0 && (
              <div className="feed-end-msg">
                You've reached the end of the feed.
              </div>
            )}

            {isLoadingMore && (
              <div className="feed-loading-more">
                Loading more...
              </div>
            )}

            {messages.length === 0 && feedError ? (
              <div className="feed-empty-msg" role="alert">
                Failed to load the feed.{' '}
                <button type="button" className="feed-retry-btn" onClick={retryFeed}>Retry</button>
              </div>
            ) : messages.length === 0 ? (
              <div className="feed-empty-msg">
                No messages to display. Be the first to post!
              </div>
            ) : (
              [...messages].reverse().map((msg, index, arr) => {
                const isConsecutive = index > 0 && arr[index - 1].user_id === msg.user_id;
                return (
                  <ChatMessage 
                    key={msg.id || index}
                    msg={msg}
                    user={user}
                    onDelete={handleDeleteMessage}
                    onReply={startReply}
                    isConsecutive={isConsecutive}
                  />
                );
              })
            )}
          </div>
        </div>

        <div className="feed-input-area">
          <form onSubmit={handleSendMessage} className="feed-input-wrapper-container">
            <div className="feed-input-form-mockup">
                {file && (
                  <div className="attached-file-chip" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem', backgroundColor: 'var(--surface-color)', borderRadius: 'var(--radius-sm)', marginBottom: '0.5rem', width: 'fit-content' }}>
                    <span style={{ fontSize: '0.875rem', color: 'var(--text-color)' }}>{file.name}</span>
                    <button type="button" onClick={() => setFile(null)} aria-label={`Remove ${file.name}`} style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '0.25rem', color: 'var(--text-muted)' }}>
                      <X size={14} />
                    </button>
                  </div>
                )}
                {replyTo && !file && (
                  <div className="reply-bar">
                    <div className="reply-bar-content" id={replyTargetId}>
                      <span className="reply-quote-author">Replying to {replyTo.user_name || 'Unknown'}</span>
                      <span className="reply-quote-text">{replyTo.content}</span>
                    </div>
                    <button type="button" className="toolbar-btn" onClick={cancelReply} aria-label="Cancel reply">
                      <X size={16} />
                    </button>
                  </div>
                )}
                <textarea
                  ref={textareaRef}
                  value={newMessage}
                  onChange={handleTextareaChange}
                  onKeyDown={handleTextareaKeyDown}
                  onPaste={handlePaste}
                  placeholder={cooldown > 0 ? `Please wait ${cooldown}s...` : (file ? `Add a note for your submission...` : isPhone ? 'Message' : `What's on your mind, ${user?.nickname || user?.username || 'Student'}?`)}
                  className="feed-input-field"
                  aria-label="Write a message"
                  aria-describedby={[replyTo && !file && replyTargetId, showCharCount && charCountId]
                    .filter(Boolean).join(' ') || undefined}
                  rows={isPhone ? 1 : 2}
                  maxLength={maxLength}
                  readOnly={cooldown > 0}
                />
                {showCharCount && (
                  <span id={charCountId} className={`feed-char-count${charsLeft <= 0 ? ' at-limit' : ''}`}>
                    {charsLeft < 0 ? `${-charsLeft} over` : `${charsLeft} left`}
                  </span>
                )}
                
                <div className="feed-toolbar">
                  <div className="feed-targeting">
                    {file ? (
                      <span className="targeting-label-for" style={{ color: 'var(--text-muted)' }}>Sending to Admin Inbox</span>
                    ) : replyTo ? (
                      // The server addresses a reply by the message it answers, so there is nothing to pick
                      <span className="targeting-label-for" style={{ color: 'var(--text-muted)' }}>
                        {!replyTo.is_global && !replyTo.target_classroom_ids?.length ? 'Private reply' : 'Same audience'}
                      </span>
                    ) : (
                      <>
                        <span className="targeting-label-for">For</span>

                        {needsClass && <Link to="/profile">Join a class to post</Link>}

                        {!filterClassroomId && classrooms.filter(c => c.id !== 'global').length > 0 && (
                          <MultiSelectDropdown
                            icon={Users}
                            compact={isNarrow && user?.role === 'admin'}
                            defaultLabel="Classes"
                            options={classrooms.filter(c => c.id !== 'global')}
                            selectedValues={targetClassrooms}
                            onChange={setTargetClassrooms}
                            disabled={isGlobal || cooldown > 0}
                          />
                        )}

                        {user?.role === 'admin' && users?.length > 0 && (
                          <MultiSelectDropdown
                            icon={UserPlus}
                            compact={isNarrow}
                            defaultLabel="Students"
                            options={users}
                            selectedValues={targetUsers}
                            onChange={setTargetUsers}
                            disabled={isGlobal || cooldown > 0}
                          />
                        )}

                        {user?.role === 'admin' && (
                          <label className="targeting-option checkbox-option" title="Send to everyone">
                            <input 
                              type="checkbox" 
                              checked={isGlobal} 
                              onChange={(e) => setIsGlobal(e.target.checked)}
                              disabled={cooldown > 0}
                            />
                            <Globe size={16} /> <span className="targeting-text">Global</span>
                          </label>
                        )}
                        
                        <label className="targeting-option checkbox-option" title="Send to online users">
                          <input 
                            type="checkbox" 
                            checked={targetLive} 
                            onChange={(e) => setTargetLive(e.target.checked)}
                            disabled={cooldown > 0}
                          />
                          <Radio size={16} /> <span className="targeting-text">Live</span>
                        </label>
                      </>
                    )}
                  </div>

                  <div className="feed-actions">
                    <input 
                      type="file" 
                      ref={fileInputRef} 
                      style={{ display: 'none' }} 
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          setFile(e.target.files[0]);
                          e.target.value = null; // reset input
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="toolbar-btn"
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach file"
                      aria-label="Attach file"
                      disabled={cooldown > 0}
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-paperclip"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
                    </button>
                    <div className="emoji-picker-wrapper" ref={emojiPickerRef}>
                        <button
                          ref={emojiToggleRef}
                          type="button"
                          className="toolbar-btn"
                          onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                          title="Add emoji"
                          aria-label="Add emoji"
                          aria-haspopup="dialog"
                          aria-expanded={showEmojiPicker}
                          disabled={cooldown > 0}
                        >
                          <Smile size={20} color={showEmojiPicker ? "var(--primary-color)" : "inherit"} />
                        </button>
                        {showEmojiPicker && (
                          <div ref={emojiDialogRef} tabIndex={-1} className="emoji-picker-container emoji-picker-container-absolute" role="dialog" aria-label="Emoji picker">
                            <React.Suspense fallback={<div>Loading emojis...</div>}>
                              <EmojiPicker
                                onEmojiClick={onEmojiClick}
                                autoFocusSearch={false}
                                theme="auto"
                                width={isPhone ? '100%' : 320}
                                height={isPhone ? 'min(400px, calc(100dvh - 12rem))' : 400}
                                // The preview strip would take most of a picker shortened by the keyboard
                                previewConfig={{ showPreview: !isPhone }}
                              />
                            </React.Suspense>
                          </div>
                        )}
                    </div>
                    <button
                      type="submit"
                      disabled={(!newMessage.trim() && !file) || isSending || needsClass}
                      aria-disabled={cooldown > 0 || undefined}
                      className="chat-send-btn"
                    >
                      <Send size={18} /> <span className={cooldown > 0 ? 'send-wait' : 'send-label'}>{cooldown > 0 ? `Wait (${cooldown}s)` : 'Post'}</span>
                    </button>
                    <span className="sr-only" role="status">
                      {[
                        replyTo && !file
                          ? `Replying to ${replyTo.user_name || 'Unknown'}: ${replyTo.content}`
                          : (cooldown > 0 ? 'Wait to post again' : ''),
                        charsLeft <= 0 ? 'Character limit reached' : '',
                      ].filter(Boolean).join('. ')}
                    </span>
                  </div>
                </div>
            </div>
          </form>
        </div>
      </div>
      <SandboxArcadeModal
        isOpen={isArcadeModalOpen}
        onClose={() => setIsArcadeModalOpen(false)}
        classId={modalClassroomId}
      />
    </div>
  );
};

export default Chat;
