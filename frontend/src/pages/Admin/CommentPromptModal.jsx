import React, { useState } from 'react';
import { MessageSquareText } from 'lucide-react';
import toast from 'react-hot-toast';
import client from '../../api/client';
import Modal from '../../components/common/Modal';
import { getErrorMessage } from '../../utils/apiError';
import { showConfirm } from '../../utils/confirm';

/** Edits the instructions behind "Generate comment" on To Review. `initial` is the GET /comment-prompt data. */
const CommentPromptModal = ({ initial, onClose }) => {
    const [prompt, setPrompt] = useState(initial.prompt);
    const [isSaving, setIsSaving] = useState(false);
    const isDirty = prompt !== initial.prompt;

    const close = async () => {
        if (isSaving) return;
        if (isDirty && !await showConfirm(
            'Your changes to the prompt are not saved.',
            { title: 'Discard changes?', confirmText: 'Discard', cancelText: 'Keep editing', destructive: true }
        )) return;
        onClose();
    };

    const save = async () => {
        setIsSaving(true);
        try {
            await client.put('/api/admin/comment-prompt', { prompt });
            toast.success('Comment prompt saved.');
            onClose();
        } catch (err) {
            toast.error(getErrorMessage(err, 'Failed to save the comment prompt.'));
            setIsSaving(false);
        }
    };

    return (
        <Modal
            isOpen
            onClose={close}
            title={<span className="advanced-modal-title"><MessageSquareText size={20} aria-hidden="true" />Comment Prompt</span>}
            maxWidth="800px"
            bodyClassName="advanced-modal-body"
        >
            <div className="comment-prompt-editor">
                <p id="comment-prompt-help">
                    Instructions for &quot;Generate comment&quot; on To Review. The student&apos;s name, pronouns, code and video transcript are added automatically, and {'{subject}, {object} and {possessive}'} become the student&apos;s pronouns.
                </p>
                <textarea
                    aria-label="Comment prompt"
                    aria-describedby="comment-prompt-help"
                    data-autofocus
                    value={prompt}
                    maxLength={initial.max_length}
                    readOnly={isSaving}
                    onChange={e => setPrompt(e.target.value)}
                />
            </div>
            <div className="advanced-modal-footer">
                <button
                    type="button"
                    className="btn-secondary comment-prompt-reset"
                    onClick={() => setPrompt(initial.default_prompt)}
                    disabled={isSaving || prompt === initial.default_prompt}
                >
                    Use default
                </button>
                <button type="button" className="btn-secondary" onClick={close} disabled={isSaving}>Cancel</button>
                <button type="button" className="btn-premium" onClick={save} disabled={isSaving || !isDirty || !prompt.trim()}>
                    {isSaving ? 'Saving...' : 'Save'}
                </button>
            </div>
        </Modal>
    );
};

export default CommentPromptModal;
