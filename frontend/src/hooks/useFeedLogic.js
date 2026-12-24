import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import toast from 'react-hot-toast';
import useAuthStore from '../store/useAuthStore';
import client from '../api/client';
import { getErrorMessage } from '../utils/apiError';
import useChatSocket from './useChatSocket';
import usePageVisible from './usePageVisible';
import { showConfirm } from '../utils/confirm';
import { GLOBAL_CLASSROOM_ID } from '../utils/constants';
import { requestIdFor } from '../utils/requestId';

const FEED_PAGE_SIZE = 20;
const SEND_COOLDOWN_SECONDS = 30;

const feedUrl = (classroomId, beforeId = null) => {
  let url = `/message/api/feed?limit=${FEED_PAGE_SIZE}`;
  if (beforeId) {
    url += `&before_id=${beforeId}`;
  }
  if (classroomId) {
    url += `&classroom_id=${classroomId}`;
  }
  return url;
};

export const useFeedLogic = (filterClassroomId = null) => {
  const { user } = useAuthStore();
  // The effects below depend on the id, not on the user object: refreshUser() replaces the object
  // after every purchase or upload, and the same person must not refetch the feed (or flash the skeleton).
  const userId = user?.id;
  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState('');
  const [loading, setLoading] = useState(true);
  // The first page of the feed could not be loaded, so an empty list is not an empty class
  const [feedError, setFeedError] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [file, setFile] = useState(null);
  // A file upload in flight: the Send button stays off until it is answered
  const [isSending, setIsSending] = useState(false);
  // The message the next send replies to
  const [replyTo, setReplyTo] = useState(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const interval = setInterval(() => {
      setCooldown(prev => prev - 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  // Targeting states
  const [targetClassrooms, setTargetClassrooms] = useState(filterClassroomId ? [filterClassroomId] : []);
  const [targetUsers, setTargetUsers] = useState([]);
  const [isGlobal, setIsGlobal] = useState(false);
  const [targetLive, setTargetLive] = useState(false);
  
  // Context lists
  const [classrooms, setClassrooms] = useState([]);
  const [users, setUsers] = useState([]);
  const [contextLoading, setContextLoading] = useState(true);
  // An empty class list means "in no class" only once the list has really arrived
  const [hasContext, setHasContext] = useState(false);

  const scrollRef = useRef(null);
  const textareaRef = useRef(null);
  const emojiPickerRef = useRef(null);
  
  const prevMessagesLength = useRef(0);
  const prevScrollHeight = useRef(0);
  const lastFirstMessageId = useRef(null);

  useEffect(() => {
    if (filterClassroomId) {
      setTargetClassrooms([filterClassroomId]);
    }
    setReplyTo(null);
  }, [filterClassroomId]);

  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const lenDiff = messages.length - prevMessagesLength.current;
    
    if (lenDiff > 0) {
      // Check if we loaded older messages.
      // Older messages are added to the end of the messages array (when index 0 is newest).
      // So if the first elements of messages are the same, it means we prepended older messages to the UI.
      const isLoadMore = prevMessagesLength.current > 0 && messages[0]?.id === lastFirstMessageId.current;
      
      if (isLoadMore) {
        // Adjust scroll position to prevent jumping
        const heightDiff = container.scrollHeight - prevScrollHeight.current;
        container.scrollTop = container.scrollTop + heightDiff;
      } else {
        // Initial load or new message
        // Scroll to bottom if it's initial load or the user was already near the bottom
        const isNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 200;
        const isOwnNewMessage = messages[0]?.user_id === user?.id;
        
        if (prevMessagesLength.current === 0 || isNearBottom || isOwnNewMessage) {
          container.scrollTop = container.scrollHeight;
        }
      }
    }

    prevMessagesLength.current = messages.length;
    prevScrollHeight.current = container.scrollHeight;
    lastFirstMessageId.current = messages[0]?.id;
  }, [messages, user?.id]);

  const onMessageReceived = useCallback((data) => {
    // If filterClassroomId is set and this message isn't global, ensure it targets this class
    if (filterClassroomId && !data.is_global) {
      if (!data.target_classroom_ids || !data.target_classroom_ids.includes(String(filterClassroomId))) {
        return; // Ignore message meant for a different class
      }
    }

    setMessages(prev => {
      const exists = prev.some(m => m.id === data.id);
      if (exists) return prev;
      return [data, ...prev]; // Prepend new message to feed
    });
  }, [filterClassroomId]);

  // Takes a deleted message out of the feed, out of the quotes that show it and out of the reply bar
  const dropMessage = useCallback((messageId) => {
    setMessages(prev => prev
      .filter(m => m.id !== messageId)
      .map(m => (m.reply_to?.id === messageId
        ? { ...m, reply_to: { id: messageId, is_deleted: true } }
        : m)));
    setReplyTo(current => (current?.id === messageId ? null : current));
  }, []);

  const onMessageDeleted = useCallback((data) => dropMessage(data.message_id), [dropMessage]);

  // Enrolled while the page is open: the new class can be posted to without a reload
  const onClassroomEnrolled = useCallback(({ classroom } = {}) => {
    if (!classroom?.id) return;
    setClassrooms(prev => (prev.some(c => c.id === classroom.id)
      ? prev
      : [...prev, classroom].sort((a, b) => a.name.localeCompare(b.name))));
  }, []);

  const { sendMessage, isConnected } = useChatSocket(onMessageReceived, onClassroomEnrolled, {
    onMessageDeleted
  });

  const fetchFeed = useCallback(async (beforeId = null, refresh = false) => {
    if (!userId) {
      setLoading(false);
      return;
    }
    if (beforeId) {
      setIsLoadingMore(true);
    }
    if (refresh) {
      setLoading(true);
    }
    try {
      const response = await client.get(feedUrl(filterClassroomId, beforeId));
      setFeedError(false);
      const feedData = response.data.messages || [];
      
      setMessages(prev => {
        if (!beforeId || refresh) return feedData;
        const merged = [...prev];
        feedData.forEach(newMsg => {
          if (!merged.some(m => m.id === newMsg.id)) {
            merged.push(newMsg);
          }
        });
        return merged;
      });

      setHasMore(feedData.length === FEED_PAGE_SIZE);
    } catch (err) {
      console.error('Failed to load feed', err);
      if (!beforeId) setFeedError(true);
      toast.error('Failed to load feed');
    } finally {
      setLoading(false);
      setIsLoadingMore(false);
    }
  }, [userId, filterClassroomId]);

  // Messages that were sent while the socket was down never arrive over it. After a reconnect, fetch
  // the newest page and fold it into what is shown: no skeleton, and the reader keeps their place.
  const catchUp = useCallback(async () => {
    if (!userId) return;
    try {
      const response = await client.get(feedUrl(filterClassroomId));
      const latest = response.data.messages || [];
      if (latest.length === 0) return;

      // lastReadMessageId follows the newest message this feed shows. A page that stops short of it
      // means more than a page was missed: what is shown no longer joins up with the new messages, so
      // start over from the newest page and let the older ones load on scroll as usual.
      const oldestFetched = latest[latest.length - 1].id;
      const lastReadId = useAuthStore.getState().lastReadMessageId;
      const joinsUp = latest.length < FEED_PAGE_SIZE || (lastReadId != null && oldestFetched <= lastReadId);

      // The fetched page replaces its own id range (so a message deleted meanwhile disappears too);
      // everything older than it stays as it is, and so does a message that arrived over the socket
      // while this request was in flight (newer than the page).
      const newestFetched = latest[0].id;
      setMessages((prev) => {
        const arrivedMeanwhile = prev.filter((m) => m.id > newestFetched);
        return joinsUp
          ? [...arrivedMeanwhile, ...latest, ...prev.filter((m) => m.id < oldestFetched)]
          : [...arrivedMeanwhile, ...latest];
      });
      if (!joinsUp) setHasMore(true);
    } catch (err) {
      // No toast: the connection is the likely reason and the user already sees that it is shaky
      console.error('Failed to fetch the messages missed while offline', err);
    }
  }, [userId, filterClassroomId]);

  // isConnected drives the catch-up: the first connect needs none (the feed was just fetched), a
  // connect after a drop does.
  const hasConnectedRef = useRef(false);
  const droppedRef = useRef(false);
  useEffect(() => {
    if (isConnected) {
      if (droppedRef.current) {
        droppedRef.current = false;
        catchUp();
      }
      hasConnectedRef.current = true;
    } else if (hasConnectedRef.current) {
      droppedRef.current = true;
    }
  }, [isConnected, catchUp]);

  const handleLoadMore = useCallback(async () => {
    if (isLoadingMore || !hasMore || messages.length === 0) return;
    const lastMessageId = messages[messages.length - 1].id;
    await fetchFeed(lastMessageId);
  }, [isLoadingMore, hasMore, messages, fetchFeed]);

  const _scrollThrottle = React.useRef(null);
  const handleScroll = (e) => {
    // Throttle to 150ms to prevent multiple concurrent load-more requests
    // while React state (isLoadingMore) hasn't settled yet between renders.
    if (_scrollThrottle.current) return;
    const { scrollTop } = e.target;
    if (scrollTop <= 100) {
      _scrollThrottle.current = setTimeout(() => {
        _scrollThrottle.current = null;
        handleLoadMore();
      }, 150);
    }
  };

  useEffect(() => {
    const initFeed = async () => {
      if (!userId) {
        setLoading(false);
        return;
      }
      // The feed does not depend on the context, so the first messages do not wait for it
      const feed = fetchFeed(null, true);
      setContextLoading(true);
      try {
        // Fetch context to get classrooms and users
        const ctxRes = await client.get('/message/api/me/context');
        const ctx = ctxRes.data;
        
        const sortedClassrooms = (ctx.classrooms || []).sort((a, b) => a.name.localeCompare(b.name));
        const sortedUsers = (ctx.users || []).sort((a, b) => {
          const nameA = a.nickname || a.username || '';
          const nameB = b.nickname || b.username || '';
          return nameA.localeCompare(nameB);
        });

        setClassrooms(sortedClassrooms);
        setUsers(sortedUsers);
        setHasContext(true);
      } catch (e) {
        console.error(e);
      } finally {
        setContextLoading(false);
      }
      await feed;
    };

    initFeed();
  }, [userId, fetchFeed, filterClassroomId]);

  const retryFeed = useCallback(() => fetchFeed(null, true), [fetchFeed]);

  // The text in the box right now, for an acknowledgement that arrives after the user typed on
  const draftRef = useRef('');
  useEffect(() => {
    draftRef.current = newMessage;
  }, [newMessage]);
  // True from the moment a message goes out until the server answers (or the wait runs out)
  const isSendingRef = useRef(false);
  // The request id of the last send the server has not confirmed: sending the same thing again reuses
  // it, so the server stores it once (see utils/requestId)
  const pendingSendRef = useRef(null);

  const handleSendMessage = async (e) => {
    if (e) e.preventDefault();
    if ((!newMessage.trim() && !file) || cooldown > 0 || isSendingRef.current) return;

    if (file) {
      const note = newMessage.trim();
      const formData = new FormData();
      formData.append('file', file);
      if (note) {
        formData.append('note', note);
      }
      formData.append('client_request_id', requestIdFor(pendingSendRef, ['file', file, note]));

      isSendingRef.current = true;
      setIsSending(true);
      const replyToId = replyTo?.id;
      try {
        await client.post('/api/submissions', formData);
        pendingSendRef.current = null;
        toast.success('File submitted successfully');
        // The box stays usable during the upload: clear only what was sent, never a file, note or reply
        // the user has started on since
        setReplyTo(current => (current?.id === replyToId ? null : current));
        setFile(current => (current === file ? null : current));
        setShowEmojiPicker(false);
        if (draftRef.current.trim() === note) {
          setNewMessage('');
          if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
          }
        }
      } catch (err) {
        const errorMsg = getErrorMessage(err, 'Failed to submit file');
        toast.error(errorMsg);
        console.error(err);
      } finally {
        isSendingRef.current = false;
        setIsSending(false);
      }
      return;
    }

    const messageToSend = newMessage.trim();

    setShowEmojiPicker(false);
    isSendingRef.current = true;
    setIsSending(true);

    // The text stays in the box and the cooldown waits until the server confirms the message: a lost
    // acknowledgement (or a refusal) must not eat what the user wrote.
    const target = JSON.stringify([isGlobal, targetLive, targetClassrooms, targetUsers]);
    const replyToId = replyTo?.id;
    sendMessage({
      content: messageToSend,
      is_global: isGlobal,
      target_live: targetLive,
      target_classrooms: targetClassrooms,
      target_users: targetUsers,
      ...(replyToId && { reply_to_id: replyToId }),
      client_request_id: requestIdFor(pendingSendRef, ['text', messageToSend, target, replyToId])
    }, (response) => {
      isSendingRef.current = false;
      setIsSending(false);
      if (response && !response.success) {
        toast.error(response.error || 'Failed to send message.');
        return;
      }
      pendingSendRef.current = null;
      // Not a reply they have picked while they waited
      setReplyTo(current => (current?.id === replyToId ? null : current));

      // Not if they have started on something else while they waited
      if (draftRef.current.trim() === messageToSend) {
        setNewMessage('');
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto';
        }
      }
      if (user?.role !== 'admin') {
        setCooldown(SEND_COOLDOWN_SECONDS);
      }
    });
  };

  const startReply = useCallback((msg) => {
    setReplyTo(msg);
    textareaRef.current?.focus();
  }, []);

  const cancelReply = useCallback(() => setReplyTo(null), []);

  const handleTextareaKeyDown = (e) => {
    if (e.key === 'Escape' && replyTo) {
      setReplyTo(null);
      return;
    }
    // Enter that confirms an input-method candidate is not a send
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const handleTextareaChange = (e) => {
    setNewMessage(e.target.value);
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  const onEmojiClick = (emojiData) => {
    setNewMessage(prev => prev + emojiData.emoji);
  };

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(event.target)) {
        setShowEmojiPicker(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const handleDeleteMessage = useCallback(async (messageId) => {
    if (!await showConfirm('Are you sure you want to delete this message?', { title: 'Delete Message', destructive: true })) return;
    try {
      await client.delete(`/message/delete_message/${messageId}`);

      dropMessage(messageId);
    } catch (err) {
      toast.error('Failed to delete message');
      console.error(err);
    }
  }, [dropMessage]);

  const toggleTargetClassroom = (id) => {
    if (filterClassroomId) return; // Disable toggling if fixed filter
    setTargetClassrooms(prev => 
      prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]
    );
  };

  const toggleTargetUser = (id) => {
    setTargetUsers(prev => 
      prev.includes(id) ? prev.filter(u => u !== id) : [...prev, id]
    );
  };

  const isPageVisible = usePageVisible();

  // Mark messages as read when the feed updates, or when a tab that was in the background is shown
  useEffect(() => {
    if (user?.id && messages.length > 0) {
      const latestMsgId = messages[0].id;
      // Follows what the feed holds, seen or not: catchUp() relies on that
      useAuthStore.getState().setLastReadMessageId(latestMsgId);
      if (!isPageVisible) return;
      const key = `last_read_message_id_${user.id}`;
      localStorage.setItem(key, latestMsgId.toString());
      useAuthStore.getState().setUnreadCount(0);
    }
  }, [messages, user?.id, isPageVisible]);

  return {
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
    hasNoClass: hasContext && user?.role === 'student' && classrooms.every(c => c.id === 'global'),
    users,
    contextLoading,
    isGlobal,
    setIsGlobal,
    targetLive,
    setTargetLive,
    targetClassrooms,
    setTargetClassrooms,
    toggleTargetClassroom,
    targetUsers,
    setTargetUsers,
    toggleTargetUser,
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
    handleLoadMore,
    cooldown,
    isSending
  };
};
